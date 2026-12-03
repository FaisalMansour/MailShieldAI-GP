import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runDeterministicChecks } from "../lib/analysis/deterministic";
import {
  computeVerdict,
  deterministicContribution,
  legacyFinalRiskScore,
  UNBACKED_AI_CAP,
  type AiVerdictInput,
} from "../lib/analysis/scoring";
import {
  headerCaseEmail,
  headerRunMetrics,
  rowPassed,
  type HeaderDataset,
  type HeaderRunRow,
} from "../lib/analysis/header-dataset";
import {
  brandEmbeddedInDomain,
  BRANDS,
  domainMatchesBrand,
  likelyLookalike,
  orgDomain,
} from "../lib/analysis/brands";
import { isTrustedAuthentication } from "../lib/analysis/sender-trust";
import { buildProviderInput } from "../lib/analysis/provider-core";
import { isInconclusiveHeaderCheck } from "../lib/analysis/inconclusive";

const dataset = JSON.parse(
  readFileSync("evaluation/header-only-cases.json", "utf8"),
) as HeaderDataset;

/** Worst case: an AI that hedges on everything because it cannot see the body. */
const HEDGING_AI: AiVerdictInput = {
  classification: "UNCERTAIN",
  estimatedRiskScore: 70,
  confidence: "LOW",
};

function run(ai: (item: HeaderDataset["cases"][number]) => AiVerdictInput) {
  return dataset.cases.map((item): HeaderRunRow => {
    const deterministic = runDeterministicChecks(headerCaseEmail(item));
    const answer = ai(item);
    const verdict = computeVerdict({
      ai: answer,
      findings: deterministic.findings,
      trustSignals: deterministic.trustSignals,
    });
    return {
      id: item.id,
      group: item.group,
      expectedClass: item.expectedClass,
      expectedBand: item.expectedBand,
      predictedClass: answer.classification,
      score: verdict.score,
      severity: verdict.severity,
    };
  });
}

function failures(rows: HeaderRunRow[], minimumThreatBand = false) {
  return rows
    .filter((row) =>
      minimumThreatBand && row.group === "threat"
        ? row.severity === "LOW"
        : !rowPassed(row),
    )
    .map((row) => `${row.id}: ${row.severity} (${row.score})`);
}

test("the header-only dataset is balanced and well formed", () => {
  const ids = new Set(dataset.cases.map((item) => item.id));
  assert.equal(ids.size, dataset.cases.length);
  const legit = dataset.cases.filter((item) => item.group === "legitimate");
  const threats = dataset.cases.filter((item) => item.group === "threat");
  assert.ok(legit.length >= 10 && threats.length >= 8);
  for (const item of legit) assert.equal(item.expectedBand, "LOW", item.id);
});

test("the old scoring turned a hedging AI into a 53% score on a real Google alert", () => {
  const google = dataset.cases.find(
    (item) => item.id === "legit-google-security-alert",
  )!;
  const deterministic = runDeterministicChecks(headerCaseEmail(google));
  assert.equal(
    legacyFinalRiskScore(
      HEDGING_AI.estimatedRiskScore,
      deterministicContribution(deterministic.findings),
    ),
    53,
  );
  const verdict = computeVerdict({
    ai: HEDGING_AI,
    findings: deterministic.findings,
    trustSignals: deterministic.trustSignals,
  });
  assert.equal(verdict.severity, "LOW");
  assert.equal(verdict.gate, "VERIFIED_SENDER");
  assert.ok(verdict.score <= 15);
});

test("each case raises exactly the expected rule findings and trust signals", () => {
  for (const item of dataset.cases) {
    const result = runDeterministicChecks(headerCaseEmail(item));
    const ids = result.findings.map((finding) => finding.checkId);
    for (const expected of item.expectFindings || [])
      assert.ok(ids.includes(expected), `${item.id} missing ${expected}`);
    const trust = result.trustSignals.map((signal) => signal.signalId);
    if (item.expectTrust)
      assert.deepEqual(trust, [item.expectTrust], `${item.id} trust`);
    else assert.deepEqual(trust, [], `${item.id} unexpected trust`);
    if (item.group === "legitimate")
      assert.deepEqual(
        result.findings
          .filter((finding) => finding.severity !== "LOW")
          .map((finding) => finding.checkId),
        [],
        `${item.id} has risk findings`,
      );
  }
});

test("with a hedging AI: no false positives and every threat still reaches MEDIUM", () => {
  const rows = run(() => HEDGING_AI);
  assert.deepEqual(failures(rows, true), []);
  const metrics = headerRunMetrics(rows);
  assert.equal(metrics.falsePositiveRate, 0);
  assert.equal(metrics.threatRecall, 1);
});

test("with a correct reference AI: every case lands in its expected band", () => {
  const rows = run((item) => item.referenceAi);
  assert.deepEqual(failures(rows), []);
  const metrics = headerRunMetrics(rows);
  assert.equal(metrics.falsePositiveRate, 0);
  assert.equal(metrics.threatRecall, 1);
  assert.equal(metrics.highRecall, 1);
  assert.ok(metrics.meanScoreLegitimate! <= 10, "legitimate mean");
  assert.ok(metrics.meanScoreThreat! >= 65, "threat mean");
});

test("uncertainty never creates risk, but concrete evidence lets the AI count", () => {
  const none = computeVerdict({
    ai: HEDGING_AI,
    findings: [],
    trustSignals: [],
  });
  assert.equal(none.aiBacked, false);
  assert.equal(none.score, UNBACKED_AI_CAP);
  assert.equal(none.severity, "LOW");
  const confident = computeVerdict({
    ai: {
      classification: "PHISHING",
      estimatedRiskScore: 80,
      confidence: "MEDIUM",
    },
    findings: [],
    trustSignals: [],
  });
  assert.equal(confident.aiBacked, true);
  assert.equal(confident.score, 60);
});

test("a confident AI threat verdict bypasses the verified-sender cap but keeps the trust credit", () => {
  const google = dataset.cases.find(
    (item) => item.id === "legit-google-security-alert",
  )!;
  const deterministic = runDeterministicChecks(headerCaseEmail(google));
  const verdict = computeVerdict({
    ai: {
      classification: "PHISHING",
      estimatedRiskScore: 90,
      confidence: "HIGH",
    },
    findings: deterministic.findings,
    trustSignals: deterministic.trustSignals,
  });
  assert.equal(verdict.gate, null);
  assert.equal(verdict.trustPoints, 25);
  assert.equal(verdict.score, 43);
});

test("aligned-authentication trust is withheld when a concrete risk finding exists", () => {
  const invoice = dataset.cases.find(
    (item) => item.id === "threat-fake-reply-invoice",
  )!;
  const deterministic = runDeterministicChecks(headerCaseEmail(invoice));
  assert.deepEqual(
    deterministic.trustSignals.map((signal) => signal.signalId),
    ["trust.aligned_authentication"],
  );
  const verdict = computeVerdict({
    ai: invoice.referenceAi,
    findings: deterministic.findings,
    trustSignals: deterministic.trustSignals,
  });
  assert.equal(verdict.trustPoints, 0);
  assert.deepEqual(verdict.appliedTrust, []);
});

test("Authentication-Results is trusted only from Gmail's own server on Gmail mail", () => {
  const raw = "mx.google.com; dmarc=pass header.from=google.com";
  assert.equal(isTrustedAuthentication(raw, "GMAIL"), true);
  assert.equal(isTrustedAuthentication(raw, "EML_UPLOAD"), false);
  assert.equal(isTrustedAuthentication(raw, undefined), false);
  assert.equal(
    isTrustedAuthentication(
      "mx.google.com.attacker.example; dmarc=pass header.from=google.com",
      "GMAIL",
    ),
    false,
  );
  assert.equal(
    isTrustedAuthentication("mail.example; dmarc=pass", "GMAIL"),
    false,
  );
  // The same verified-looking Google headers in an uploaded EML earn no trust.
  const google = dataset.cases.find(
    (item) => item.id === "legit-google-security-alert",
  )!;
  const uploaded = runDeterministicChecks({
    ...headerCaseEmail(google),
    source: "EML_UPLOAD",
  });
  assert.deepEqual(uploaded.trustSignals, []);
  assert.equal(uploaded.senderFacts.trustedAuthentication, false);
});

test("brand helpers separate real brand domains from look-alikes", () => {
  for (const real of [
    "accounts.google.com",
    "paypal.com",
    "www.amazon.sa",
    "accountprotection.microsoft.com",
    "netflix.com",
  ])
    assert.equal(likelyLookalike(real), false, real);
  for (const fake of [
    "g00gle.example",
    "paypa1.example",
    "micros0ft-security.example",
    "google.com.evil.example",
    "xn--pypal-4ve.com",
  ])
    assert.equal(likelyLookalike(fake), true, fake);
  const amazon = BRANDS.find((brand) => brand.name === "Amazon")!;
  const paypal = BRANDS.find((brand) => brand.name === "PayPal")!;
  assert.equal(domainMatchesBrand("amazon.sa", amazon), true);
  assert.equal(domainMatchesBrand("amazon.com.br", amazon), true);
  assert.equal(domainMatchesBrand("paypal.xyz", paypal), false);
  assert.equal(orgDomain("help.it.university.example"), "university.example");
  assert.equal(
    brandEmbeddedInDomain("paypal-security.example")?.name,
    "PayPal",
  );
  assert.equal(brandEmbeddedInDomain("paypal.com"), null);
});

test("header-only provider input carries trust facts but never body content", () => {
  const google = dataset.cases.find(
    (item) => item.id === "legit-google-security-alert",
  )!;
  const email = {
    ...headerCaseEmail(google),
    body: "SECRET BODY TEXT",
    links: [{ url: "https://secret.example/path" }],
    attachments: [
      { fileName: "secret.pdf", mimeType: "application/pdf", sizeBytes: 1 },
    ],
  };
  const input = buildProviderInput(email, runDeterministicChecks(email));
  const serialized = JSON.stringify(input);
  assert.doesNotMatch(serialized, /SECRET BODY|secret\.example|secret\.pdf/);
  assert.equal(
    input.deterministicChecks.trustSignals[0].signalId,
    "trust.verified_brand",
  );
  assert.equal(input.deterministicChecks.senderFacts.verifiedBrand, "Google");
});

test("Gmail's Spam label is weak context for authenticated senders and never decides a verdict alone", () => {
  const spamFinding = (id: string) => {
    const item = dataset.cases.find((entry) => entry.id === id)!;
    const deterministic = runDeterministicChecks(headerCaseEmail(item));
    return {
      deterministic,
      spam: deterministic.findings.find(
        (finding) => finding.checkId === "gmail.spam_label",
      )!,
    };
  };
  // A verified brand that Gmail misfiled: LOW, trust still applies, capped.
  const github = spamFinding("legit-github-notice-in-spam");
  assert.equal(github.spam.severity, "LOW");
  const verdict = computeVerdict({
    ai: HEDGING_AI,
    findings: github.deterministic.findings,
    trustSignals: github.deterministic.trustSignals,
  });
  assert.equal(verdict.aiBacked, false);
  assert.equal(verdict.gate, "VERIFIED_SENDER");
  assert.equal(verdict.severity, "LOW");
  // Spam from a sender Gmail could not verify is stronger evidence.
  assert.equal(spamFinding("threat-spam-lottery").spam.severity, "MEDIUM");
});

/* Evasion attempts: header tricks an attacker controls. */

function gmailEmail(sender: string, authenticationResults: string) {
  return {
    sender,
    replyTo: null,
    subject: "Security alert",
    body: "",
    links: [],
    attachments: [],
    contentScope: "HEADERS_ONLY" as const,
    source: "GMAIL" as const,
    gmailLabels: ["INBOX"],
    headers: {
      authenticationResults,
      messageId: "<evasion@relay.example>",
      returnPath: null,
      inReplyTo: null,
      references: null,
      listUnsubscribe: null,
    },
  };
}

const ids = (result: ReturnType<typeof runDeterministicChecks>) =>
  result.findings.map((item) => item.checkId);

test("evasion: a fake 'dmarc=pass' inside Gmail's SPF comment never earns trust", () => {
  // The attacker picks the envelope address dmarc=pass@evil-relay.example;
  // Gmail echoes it in the SPF comment before the real dmarc=fail result.
  const result = runDeterministicChecks(
    gmailEmail(
      "Google <no-reply@accounts.google.com>",
      "mx.google.com; dkim=none; spf=pass (google.com: domain of dmarc=pass@evil-relay.example designates 203.0.113.5 as permitted sender) smtp.mailfrom=dmarc=pass@evil-relay.example; dmarc=fail (p=QUARANTINE sp=QUARANTINE dis=QUARANTINE) header.from=accounts.google.com",
    ),
  );
  assert.deepEqual(result.trustSignals, []);
  assert.equal(result.senderFacts.dmarcAlignedPass, false);
  assert.equal(result.authentication.dmarc, "FAIL");
  assert.ok(ids(result).includes("sender.brand_dmarc_fail"));
});

test("evasion: two DMARC results in one header are ambiguous and never a pass", () => {
  const result = runDeterministicChecks(
    gmailEmail(
      "Google <no-reply@accounts.google.com>",
      "mx.google.com; dmarc=pass header.from=accounts.google.com; dmarc=fail header.from=accounts.google.com",
    ),
  );
  assert.deepEqual(result.trustSignals, []);
});

test("evasion: an address hidden in a quoted display name is not the sender", () => {
  const result = runDeterministicChecks(
    gmailEmail(
      '"Google <no-reply@accounts.google.com>" <alerts@evil-relay.example>',
      "mx.google.com; dkim=pass header.i=@evil-relay.example; spf=pass smtp.mailfrom=alerts@evil-relay.example; dmarc=pass (p=NONE) header.from=evil-relay.example",
    ),
  );
  assert.equal(result.senderFacts.fromOrgDomain, "evil-relay.example");
  assert.equal(result.senderFacts.verifiedBrand, null);
  assert.ok(ids(result).includes("sender.display_address_mismatch"));
  assert.ok(ids(result).includes("sender.brand_name_mismatch"));
});

test("evasion: a From domain that disagrees with Gmail's DMARC header.from is flagged", () => {
  const result = runDeterministicChecks(
    gmailEmail(
      "Google <no-reply@accounts.google.com>",
      "mx.google.com; dkim=pass header.i=@evil-relay.example; spf=pass smtp.mailfrom=x@evil-relay.example; dmarc=pass (p=NONE) header.from=evil-relay.example",
    ),
  );
  assert.deepEqual(result.trustSignals, []);
  assert.ok(ids(result).includes("sender.from_mismatch"));
});

test("evasion: disguised brand names in the display name are still recognized", () => {
  const auth =
    "mx.google.com; dkim=pass header.i=@pay-support.example; spf=pass smtp.mailfrom=service@pay-support.example; dmarc=pass (p=NONE) header.from=pay-support.example";
  for (const name of [
    "PаyPal Support", // Cyrillic a
    "Pay​Pal", // zero-width space
    "P a y P a l",
    "P.a.y.P.a.l",
    "PayPaI Service", // capital I instead of l
    "\u{1D40F}\u{1D41A}\u{1D432}\u{1D40F}\u{1D41A}\u{1D425}", // math bold
  ]) {
    const result = runDeterministicChecks(
      gmailEmail(`${name} <service@pay-support.example>`, auth),
    );
    const mismatch = result.findings.find(
      (item) => item.checkId === "sender.brand_name_mismatch",
    );
    assert.equal(mismatch?.severity, "HIGH", name);
  }
  const leet = runDeterministicChecks(
    gmailEmail("G00gle Security <alerts@pay-support.example>", auth),
  );
  assert.ok(ids(leet).includes("sender.brand_name_mismatch"));
});

test("evasion checks do not flag ordinary sender names", () => {
  const auth =
    "mx.google.com; dkim=pass header.i=@substack.com; spf=pass smtp.mailfrom=bounce@substack.com; dmarc=pass (p=NONE) header.from=substack.com";
  for (const name of [
    "Lenny's Newsletter",
    "Something.ai",
    "Dr. A. B. Smith",
    "Corner Books",
  ]) {
    const result = runDeterministicChecks(
      gmailEmail(`${name} <hello@substack.com>`, auth),
    );
    assert.deepEqual(ids(result), [], name);
    assert.equal(
      result.trustSignals[0]?.signalId,
      "trust.aligned_authentication",
    );
  }
});

test("a verified brand used as a relay for risky content keeps only a small trust credit", () => {
  // Live DeepSeek answer on this case (2026-11-29): SUSPICIOUS 48 (MEDIUM).
  // With the full -25 brand credit it scored 27 (LOW) and was missed.
  const drive = dataset.cases.find(
    (item) => item.id === "threat-google-drive-share-abuse",
  )!;
  const deterministic = runDeterministicChecks(headerCaseEmail(drive));
  const verdict = computeVerdict({
    ai: {
      classification: "SUSPICIOUS",
      estimatedRiskScore: 48,
      confidence: "MEDIUM",
    },
    findings: deterministic.findings,
    trustSignals: deterministic.trustSignals,
  });
  assert.equal(verdict.trustPoints, 5);
  assert.equal(verdict.gate, null);
  assert.equal(verdict.severity, "MEDIUM");
});

/* Brand named in the subject by a sender the brand does not own. */

function subjectEmail(sender: string, subject: string, fromDomain: string) {
  return {
    ...gmailEmail(
      sender,
      `mx.google.com; dkim=pass header.i=@${fromDomain}; spf=pass smtp.mailfrom=x@${fromDomain}; dmarc=pass (p=NONE) header.from=${fromDomain}`,
    ),
    subject,
  };
}

function subjectFinding(sender: string, subject: string, fromDomain: string) {
  return runDeterministicChecks(
    subjectEmail(sender, subject, fromDomain),
  ).findings.find((item) => item.checkId === "sender.brand_in_subject");
}

test("a brand receipt from a free mailbox is flagged from the subject alone", () => {
  // Real header-only case (2026-11-29): "PayPal receipt" from a personal
  // Gmail account scored 14 (LOW) with no rule finding.
  const finding = subjectFinding(
    "Faisal AlReshaid <someone@gmail.com>",
    "PayPal receipt",
    "gmail.com",
  );
  assert.equal(finding?.severity, "MEDIUM");
  assert.equal(finding?.sourceField, "subject");
  // A disguised brand name is a deliberate trick, even from a company domain.
  assert.equal(
    subjectFinding(
      "Billing <billing@shop.example>",
      "Your PayPaI invoice",
      "shop.example",
    )?.severity,
    "MEDIUM",
  );
  // A company domain that is not the brand is weaker evidence.
  assert.equal(
    subjectFinding(
      "Billing <billing@shop.example>",
      "Your PayPal payment",
      "shop.example",
    )?.severity,
    "LOW",
  );
});

test("the subject brand rule ignores the brand itself, other brands, and plain mentions", () => {
  const cases: [string, string, string][] = [
    // The brand's own domain.
    ["PayPal <service@paypal.com>", "Your PayPal receipt", "paypal.com"],
    // A verified brand writing about another brand's product.
    [
      "Amazon <ship@amazon.com>",
      "Your Apple AirPods order has shipped",
      "amazon.com",
    ],
    // No transactional word: a personal note or newsletter.
    ["A Friend <someone@gmail.com>", "Google I/O recap", "gmail.com"],
    [
      "Newsletter <hi@substack.com>",
      "Why Microsoft bought GitHub",
      "substack.com",
    ],
    // Ordinary subjects with no brand.
    ["A Friend <someone@gmail.com>", "Order of the day", "gmail.com"],
    ["A Friend <someone@gmail.com>", "Invoice for 1001 chairs", "gmail.com"],
  ];
  for (const [sender, subject, fromDomain] of cases)
    assert.equal(
      subjectFinding(sender, subject, fromDomain),
      undefined,
      subject,
    );
  // When the display name already claims the brand, that finding covers it.
  const result = runDeterministicChecks(
    subjectEmail("PayPal <someone@gmail.com>", "PayPal receipt", "gmail.com"),
  );
  assert.ok(ids(result).includes("sender.brand_name_mismatch"));
  assert.ok(!ids(result).includes("sender.brand_in_subject"));
});

test("a header-only LOW score with a warning sign is labeled inconclusive, never safe", () => {
  const medium = [{ severity: "MEDIUM" }];
  const low = [{ severity: "LOW" }];
  const headers = { analysisScope: "HEADERS_ONLY", severity: "LOW" };
  assert.equal(isInconclusiveHeaderCheck(headers, medium), true);
  // Only LOW findings, or none: the LOW label stands.
  assert.equal(isInconclusiveHeaderCheck(headers, low), false);
  assert.equal(isInconclusiveHeaderCheck(headers, []), false);
  // The body was read: the score is a real answer.
  for (const analysisScope of ["DEEP_CHECK", "FULL"])
    assert.equal(
      isInconclusiveHeaderCheck({ analysisScope, severity: "LOW" }, medium),
      false,
    );
  // Already MEDIUM or HIGH: no relabel.
  assert.equal(
    isInconclusiveHeaderCheck({ ...headers, severity: "MEDIUM" }, medium),
    false,
  );
});
