import test from "node:test";
import assert from "node:assert/strict";
import { runDeterministicChecks } from "../lib/analysis/deterministic";
import type { AnalysisResponse } from "../lib/analysis/schema";
import type { AnalysisEmail } from "../lib/analysis/types";
import { verifyAiReport } from "../lib/analysis/verify";

const fullEmail: AnalysisEmail = {
  contentScope: "FULL",
  source: "EML_UPLOAD",
  sender: "Accounts Team <alerts@external.example>",
  replyTo: null,
  subject: "Account notice",
  body: "Please review   your\nrecent statement at https://portal.external.example/statement today.",
  links: [{ url: "https://portal.external.example/statement" }],
  attachments: [
    { fileName: "statement.pdf", mimeType: "application/pdf", sizeBytes: 900 },
  ],
  headers: {
    authenticationResults: "mx.example; spf=pass; dkim=pass; dmarc=pass",
    messageId: "<n1@external.example>",
  },
};

const headerEmail: AnalysisEmail = {
  ...fullEmail,
  contentScope: "HEADERS_ONLY",
  body: "",
  links: [],
  attachments: [],
};

function answer(overrides: Partial<AnalysisResponse> = {}): AnalysisResponse {
  return {
    classification: "SUSPICIOUS",
    estimatedRiskScore: 45,
    severity: "MEDIUM",
    confidence: "MEDIUM",
    overview: "Test answer.",
    observedEvidence: [],
    interpretations: [],
    suspiciousLocations: [],
    possibleAttackMethod: "None identified.",
    recommendedActions: ["Review the message."],
    limitations: ["Test limitation."],
    humanReviewRecommended: false,
    ...overrides,
  };
}

function verify(email: AnalysisEmail, report: AnalysisResponse) {
  return verifyAiReport(report, email, runDeterministicChecks(email));
}

test("verifier keeps quotes found in the input, ignoring case, spacing, and wrapping quotes", () => {
  const { report, notes } = verify(
    fullEmail,
    answer({
      observedEvidence: [
        {
          source: "BODY",
          label: "Body",
          exactValue: '"please review your recent statement"',
        },
        {
          source: "URL",
          label: "Link",
          exactValue: "<https://portal.external.example/statement>",
        },
        { source: "SUBJECT", label: "Subject", exactValue: "Account notice" },
        {
          source: "ATTACHMENT_METADATA",
          label: "File",
          exactValue: "statement.pdf",
        },
      ],
    }),
  );
  assert.equal(report.observedEvidence.length, 4);
  assert.deepEqual(notes, []);
});

test("verifier drops evidence the AI invented", () => {
  const { report, notes } = verify(
    fullEmail,
    answer({
      observedEvidence: [
        { source: "BODY", label: "Body", exactValue: "Please review" },
        {
          source: "BODY",
          label: "Invented",
          exactValue: "enter your password here",
        },
        {
          source: "URL",
          label: "Invented",
          exactValue: "http://203.0.113.9/login",
        },
      ],
    }),
  );
  assert.deepEqual(
    report.observedEvidence.map((item) => item.label),
    ["Body"],
  );
  assert.match(notes.join(" "), /2 AI evidence items were removed/);
});

test("header-only: body, link, and attachment evidence is always dropped", () => {
  const { report, notes } = verify(
    headerEmail,
    answer({
      observedEvidence: [
        // Even text that happens to appear in a header cannot be BODY evidence.
        { source: "BODY", label: "Body", exactValue: "Account notice" },
        { source: "URL", label: "Link", exactValue: "external.example" },
        {
          source: "ATTACHMENT_METADATA",
          label: "File",
          exactValue: "statement.pdf",
        },
        { source: "SUBJECT", label: "Subject", exactValue: "Account notice" },
      ],
    }),
  );
  assert.deepEqual(
    report.observedEvidence.map((item) => item.source),
    ["SUBJECT"],
  );
  assert.match(notes.join(" "), /not read in header-only mode/);
});

test("contradictory answers become uncertain with low confidence", () => {
  const legit = verify(
    fullEmail,
    answer({
      classification: "LEGITIMATE",
      estimatedRiskScore: 75,
      confidence: "HIGH",
    }),
  ).report;
  assert.equal(legit.classification, "UNCERTAIN");
  assert.equal(legit.confidence, "LOW");
  assert.equal(legit.humanReviewRecommended, true);

  const phishing = verify(
    fullEmail,
    answer({
      classification: "PHISHING",
      estimatedRiskScore: 5,
      confidence: "HIGH",
    }),
  ).report;
  assert.equal(phishing.classification, "UNCERTAIN");

  // Consistent answers are left alone.
  const fine = verify(
    fullEmail,
    answer({ classification: "LEGITIMATE", estimatedRiskScore: 10 }),
  ).report;
  assert.equal(fine.classification, "LEGITIMATE");
  assert.equal(fine.confidence, "MEDIUM");
});

test("a confident threat verdict with no verifiable support loses its confidence", () => {
  const unsupported = verify(
    fullEmail,
    answer({
      classification: "PHISHING",
      estimatedRiskScore: 85,
      confidence: "HIGH",
      observedEvidence: [
        { source: "BODY", label: "Invented", exactValue: "wire the money" },
      ],
    }),
  );
  assert.equal(unsupported.report.classification, "PHISHING");
  assert.equal(unsupported.report.confidence, "LOW");
  assert.match(unsupported.notes.join(" "), /no verifiable evidence/);

  // One real quote is enough support.
  const supported = verify(
    fullEmail,
    answer({
      classification: "PHISHING",
      estimatedRiskScore: 85,
      confidence: "HIGH",
      observedEvidence: [
        { source: "BODY", label: "Body", exactValue: "recent statement" },
      ],
    }),
  ).report;
  assert.equal(supported.confidence, "HIGH");
});

test("the AI severity label always matches its score", () => {
  const { report } = verify(
    fullEmail,
    answer({ estimatedRiskScore: 82, severity: "LOW" }),
  );
  assert.equal(report.severity, "HIGH");
});

test("verifier accepts condensed facts and joined header fragments, but not altered ones", () => {
  // Shapes taken from a real stored DeepSeek report (2026-11-29).
  const gmail: AnalysisEmail = {
    contentScope: "HEADERS_ONLY",
    source: "GMAIL",
    gmailLabels: ["IMPORTANT", "CATEGORY_PERSONAL", "INBOX"],
    sender: "A Person <someone@gmail.com>",
    replyTo: null,
    subject: "Lunch plans",
    body: "",
    links: [],
    attachments: [],
    headers: {
      authenticationResults:
        "mx.google.com; dkim=pass header.i=@gmail.com header.s=20230601 header.b=abc; spf=pass (google.com: domain of someone@gmail.com designates 209.85.220.41 as permitted sender) smtp.mailfrom=someone@gmail.com; dmarc=pass (p=NONE sp=QUARANTINE dis=NONE) header.from=gmail.com",
      returnPath: "<someone@gmail.com>",
    },
  };
  const { report } = verify(
    gmail,
    answer({
      observedEvidence: [
        {
          source: "AUTHENTICATION_RESULT",
          label: "Joined fragments",
          exactValue:
            "spf=pass (google.com: domain of someone@gmail.com designates 209.85.220.41 as permitted sender); dmarc=pass (p=NONE sp=QUARANTINE dis=NONE) header.from=gmail.com",
        },
        {
          source: "DETERMINISTIC_CHECK",
          label: "Sender facts",
          exactValue:
            "freemail=true, verifiedBrand=null, displayNameBrand=null, dmarcAlignedPass=true, gmailLabels=IMPORTANT, CATEGORY_PERSONAL, INBOX",
        },
        {
          source: "AUTHENTICATION_RESULT",
          label: "Altered",
          exactValue: "spf=fail; dmarc=pass",
        },
        {
          source: "DETERMINISTIC_CHECK",
          label: "Altered fact",
          exactValue: "freemail=false",
        },
      ],
    }),
  );
  assert.deepEqual(
    report.observedEvidence.map((item) => item.label),
    ["Joined fragments", "Sender facts"],
  );
});
