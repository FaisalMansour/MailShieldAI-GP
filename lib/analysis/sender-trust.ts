import {
  brandEmbeddedInDomain,
  brandForDomain,
  displayNameBrandMatch,
  domainMatchesBrand,
  isFreemail,
  likelyLookalike,
  orgDomain,
} from "./brands";
import {
  CHECK_VERSION,
  type AnalysisEmail,
  type AuthenticationEvidence,
  type DeterministicFindingData,
  type FindingSeverity,
  type SenderFacts,
  type TrustSignal,
} from "./types";

/** Subject words that make a brand mention look like account or payment mail. */
const TRANSACTIONAL_SUBJECT =
  /\b(receipts?|invoices?|payments?|paid|orders?|refunds?|billing|bills?|transactions?|charges?|subscriptions?|renewal|accounts?|verify|verification|password|sign[- ]?in|log[- ]?in|suspended|locked|security|statements?|shipments?|delivery|parcels?|packages?)\b/i;

/** Gmail's own authentication server ID in the Authentication-Results it adds. */
export const GMAIL_AUTHSERV_ID = "mx.google.com";

/** Gmail system labels kept for analysis. User label IDs are never kept. */
export const GMAIL_SYSTEM_LABELS = new Set([
  "INBOX",
  "SPAM",
  "IMPORTANT",
  "CATEGORY_PERSONAL",
  "CATEGORY_SOCIAL",
  "CATEGORY_PROMOTIONS",
  "CATEGORY_UPDATES",
  "CATEGORY_FORUMS",
]);

export function systemLabels(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (item): item is string =>
          typeof item === "string" && GMAIL_SYSTEM_LABELS.has(item),
      ),
    ),
  ];
}

export function finding(
  checkId: string,
  severity: FindingSeverity,
  explanation: string,
  supportingValue: string,
  sourceField: string,
): DeterministicFindingData {
  return {
    checkId,
    severity,
    explanation,
    supportingValue: supportingValue.slice(0, 1000),
    sourceField,
    checkVersion: CHECK_VERSION,
  };
}

/**
 * Remove RFC 5322 quoted strings and (nested) comments. Attackers hide a fake
 * address inside them: `"Google <no-reply@google.com>" <x@evil.example>`.
 */
function stripQuotedAndComments(value: string, keepQuoted = false) {
  let out = "";
  let depth = 0;
  let quoted = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (char === "\\" && (quoted || depth > 0)) {
      if (quoted && keepQuoted) out += value.slice(index, index + 2);
      index++;
      continue;
    }
    if (!quoted && char === "(") depth++;
    else if (!quoted && char === ")" && depth > 0) depth--;
    else if (depth === 0 && char === '"') {
      quoted = !quoted;
      out += keepQuoted ? char : " ";
    } else if (depth === 0 && (!quoted || keepQuoted)) out += char;
  }
  return out;
}

/** The real address: the last angle address outside quotes and comments. */
export function mailbox(value: string | null) {
  if (!value) return null;
  const clean = stripQuotedAndComments(value);
  const bracketed = [...clean.matchAll(/<\s*([^<>\s]+@[^<>\s]+)\s*>/g)].at(-1);
  const plain = clean.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return (bracketed?.[1] || plain?.[0] || "").toLowerCase() || null;
}

/** Display name: everything before the real (last) angle address. */
export function displayName(value: string | null) {
  if (!value) return null;
  const clean = stripQuotedAndComments(value, true);
  const cut = clean.lastIndexOf("<");
  if (cut <= 0) return null;
  const name = clean
    .slice(0, cut)
    .trim()
    .replace(/^"([\s\S]*)"$/, "$1")
    .replace(/\\(.)/g, "$1")
    .trim();
  return name || null;
}

/**
 * Authentication-Results split into result segments (RFC 8601): comments
 * and quoted strings removed first, so attacker-controlled text inside them
 * (for example an envelope address `dmarc=pass@evil.example` that Gmail
 * echoes in the SPF comment) can never be read as a result.
 */
export function resultSegments(raw: string) {
  return stripQuotedAndComments(raw)
    .split(";")
    .slice(1)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((text) => {
      const match = text.match(/^([a-z0-9_-]+)\s*=\s*([a-z_-]+)/i);
      return match
        ? {
            method: match[1].toLowerCase(),
            result: match[2].toLowerCase(),
            text,
          }
        : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

export function domain(address: string | null) {
  const parsed = mailbox(address);
  return parsed?.split("@")[1] || null;
}

/**
 * PASS only when every result for the method passes. Several DMARC results
 * in one header are ambiguous and never count as a pass.
 */
function authValue(raw: string, name: string) {
  const results = resultSegments(raw).filter((item) => item.method === name);
  if (!results.length) return "UNKNOWN" as const;
  if (name === "dmarc" && results.length > 1) return "FAIL" as const;
  if (name === "dkim")
    return results.some((item) => item.result === "pass")
      ? ("PASS" as const)
      : ("FAIL" as const);
  return results.every((item) => item.result === "pass")
    ? ("PASS" as const)
    : ("FAIL" as const);
}

/** The authserv-id is the first token of Authentication-Results (RFC 8601). */
export function authservId(raw: string | null | undefined) {
  const first = (raw || "").split(";")[0]?.trim().split(/\s+/)[0];
  return first ? first.toLowerCase() : null;
}

/** `header.from` of the DMARC result, if present. */
function dmarcHeaderFrom(raw: string) {
  const part = resultSegments(raw).find((item) => item.method === "dmarc");
  return part?.text.match(/header\.from\s*=\s*([^\s;]+)/i)?.[1]?.toLowerCase();
}

/**
 * Trusted only when the email came from Gmail and the top header was added by
 * Gmail itself. For EML uploads or other servers, the values remain
 * unverified header text.
 */
export function isTrustedAuthentication(
  raw: string | null | undefined,
  source: AnalysisEmail["source"],
) {
  return source === "GMAIL" && authservId(raw) === GMAIL_AUTHSERV_ID;
}

export function parseAuthenticationResults(
  raw: string | null | undefined,
  trusted = false,
): AuthenticationEvidence {
  const value = raw || "";
  return {
    spf: authValue(value, "spf"),
    dkim: authValue(value, "dkim"),
    dmarc: authValue(value, "dmarc"),
    raw: raw || null,
    trustLimitation: trusted
      ? "Authentication-Results was added by Gmail (mx.google.com) when the message arrived. MailShield did not query DNS itself."
      : "Authentication-Results is unverified message-header evidence. MailShield did not independently query DNS or validate the header chain.",
  };
}

export function senderFacts(email: AnalysisEmail): SenderFacts {
  const raw = email.headers.authenticationResults || "";
  const trustedAuthentication = isTrustedAuthentication(raw, email.source);
  const fromDomain = domain(email.sender);
  const fromOrgDomain = orgDomain(fromDomain);
  const headerFrom = dmarcHeaderFrom(raw);
  const dmarcAlignedPass =
    trustedAuthentication &&
    authValue(raw, "dmarc") === "PASS" &&
    Boolean(fromOrgDomain) &&
    Boolean(headerFrom) &&
    orgDomain(headerFrom) === fromOrgDomain;
  return {
    fromDomain,
    fromOrgDomain,
    replyToOrgDomain: orgDomain(domain(email.replyTo)),
    returnPathOrgDomain: orgDomain(domain(email.headers.returnPath || null)),
    freemail: isFreemail(fromOrgDomain),
    verifiedBrand: brandForDomain(fromOrgDomain)?.name || null,
    displayNameBrand:
      displayNameBrandMatch(displayName(email.sender))?.brand.name || null,
    trustedAuthentication,
    dmarcAlignedPass,
    gmailLabels: systemLabels(email.gmailLabels),
  };
}

/**
 * Trust signals lower risk. Only verified facts count: DMARC must pass in
 * Gmail's own header for the exact From organization. DMARC on a free-mail
 * domain earns nothing, because anyone can open such a mailbox.
 */
export function trustSignals(facts: SenderFacts): TrustSignal[] {
  if (!facts.dmarcAlignedPass || facts.freemail || !facts.fromOrgDomain)
    return [];
  if (facts.verifiedBrand)
    return [
      {
        signalId: "trust.verified_brand",
        points: 25,
        explanation: `Gmail verified (DMARC pass) that this message really came from ${facts.verifiedBrand}'s own domain.`,
        supportingValue: facts.fromOrgDomain,
      },
    ];
  return [
    {
      signalId: "trust.aligned_authentication",
      points: 5,
      explanation:
        "Gmail verified (DMARC pass) that the From domain really sent this message. This proves the sender's identity, not its intent.",
      supportingValue: facts.fromOrgDomain,
    },
  ];
}

/** Sender-identity risk checks that use the facts above. */
export function senderRiskFindings(
  email: AnalysisEmail,
  facts: SenderFacts,
): DeterministicFindingData[] {
  const findings: DeterministicFindingData[] = [];
  const name = displayName(email.sender);
  const nameMatch = displayNameBrandMatch(name);
  const displayBrand = nameMatch?.brand || null;
  const raw = email.headers.authenticationResults || "";

  // Gmail's DMARC result names the From domain it actually evaluated. If our
  // parse of the From header disagrees, the header was crafted to confuse
  // parsers; trust Gmail, not the header text.
  const gmailHeaderFrom = facts.trustedAuthentication
    ? orgDomain(dmarcHeaderFrom(raw))
    : null;
  if (
    gmailHeaderFrom &&
    facts.fromOrgDomain &&
    gmailHeaderFrom !== facts.fromOrgDomain
  )
    findings.push(
      finding(
        "sender.from_mismatch",
        "HIGH",
        `The From header appears to show ${facts.fromOrgDomain}, but Gmail evaluated the sender as ${gmailHeaderFrom}. The header was likely crafted to mislead.`,
        `${facts.fromOrgDomain} vs ${gmailHeaderFrom}`,
        "sender",
      ),
    );

  // An address hidden in the display name is reported by
  // sender.display_address_mismatch in deterministic.ts.

  if (
    displayBrand &&
    facts.fromOrgDomain &&
    !domainMatchesBrand(facts.fromOrgDomain, displayBrand)
  )
    findings.push(
      finding(
        "sender.brand_name_mismatch",
        facts.freemail || nameMatch?.obfuscated ? "HIGH" : "MEDIUM",
        nameMatch?.obfuscated
          ? `The display name imitates ${displayBrand.name} using look-alike, spaced, or invisible characters, and the sender domain does not belong to ${displayBrand.name}.`
          : facts.freemail
            ? `The display name claims to be ${displayBrand.name}, but the message was sent from a free mailbox.`
            : `The display name claims to be ${displayBrand.name}, but the sender domain does not belong to ${displayBrand.name}.`,
        `${name} -> ${facts.fromOrgDomain}`,
        "sender",
      ),
    );

  // A brand named in the subject of a transactional-looking message ("PayPal
  // receipt") from a domain the brand does not own. Skipped when the display
  // name already claims the same brand (reported above), and when the sender
  // is itself a verified brand (Amazon mailing about an Apple product).
  const subject = email.subject || "";
  const subjectMatch = displayNameBrandMatch(subject);
  const subjectBrand = subjectMatch?.brand || null;
  if (
    subjectBrand &&
    subjectBrand.name !== displayBrand?.name &&
    facts.fromOrgDomain &&
    !facts.verifiedBrand &&
    !domainMatchesBrand(facts.fromOrgDomain, subjectBrand) &&
    TRANSACTIONAL_SUBJECT.test(subject)
  )
    findings.push(
      finding(
        "sender.brand_in_subject",
        facts.freemail || subjectMatch?.obfuscated ? "MEDIUM" : "LOW",
        facts.freemail
          ? `The subject presents this as a ${subjectBrand.name} message, but it was sent from a free mailbox, not from ${subjectBrand.name}.`
          : `The subject presents this as a ${subjectBrand.name} message, but the sender domain does not belong to ${subjectBrand.name}.`,
        `${subject} -> ${facts.fromOrgDomain}`,
        "subject",
      ),
    );

  if (facts.fromDomain && likelyLookalike(facts.fromDomain))
    findings.push(
      finding(
        "sender.lookalike_domain",
        "HIGH",
        "The sender domain uses punycode, non-ASCII characters, or a brand-like misspelling.",
        facts.fromDomain,
        "sender",
      ),
    );
  else {
    const embedded = brandEmbeddedInDomain(facts.fromOrgDomain);
    if (embedded)
      findings.push(
        finding(
          "sender.brand_in_domain",
          displayBrand?.name === embedded.name ? "HIGH" : "MEDIUM",
          `The sender domain contains the name ${embedded.name} but is not one of ${embedded.name}'s domains.`,
          facts.fromOrgDomain || "",
          "sender",
        ),
      );
  }

  if (
    facts.trustedAuthentication &&
    authValue(raw, "dmarc") === "FAIL" &&
    (facts.verifiedBrand || displayBrand)
  )
    findings.push(
      finding(
        "sender.brand_dmarc_fail",
        "HIGH",
        "Gmail reports that DMARC failed for a message presenting itself as a well-known brand. This is a strong sign of spoofing.",
        raw,
        "authentication result",
      ),
    );

  // Gmail's spam filter often catches wanted mail (newsletters, receipts,
  // small senders), and spam usually means "unwanted", not "malicious". So the
  // label alone is weak context. It is stronger only when Gmail also could not
  // verify the sender, the pattern most real spoofing and scam mail shows.
  if (facts.gmailLabels.includes("SPAM"))
    findings.push(
      facts.dmarcAlignedPass
        ? finding(
            "gmail.spam_label",
            "LOW",
            "Gmail placed this message in Spam, but the sender authenticated correctly. Spam filters often catch wanted mail, so this alone is weak evidence.",
            "SPAM",
            "gmail label",
          )
        : finding(
            "gmail.spam_label",
            "MEDIUM",
            "Gmail placed this message in Spam and could not verify the sender with DMARC.",
            "SPAM",
            "gmail label",
          ),
    );

  return findings;
}
