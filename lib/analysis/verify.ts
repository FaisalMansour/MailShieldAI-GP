import { buildProviderInput } from "./provider-core";
import type { AnalysisResponse } from "./schema";
import { isThreatClassification, severityForScore } from "./scoring";
import type { AnalysisEmail, DeterministicResult } from "./types";

/** Evidence sources that only exist when the message content was read. */
const CONTENT_SOURCES = new Set(["BODY", "URL", "ATTACHMENT_METADATA"]);

/** Threat verdicts that contradict a low score (and vice versa). */
const STRONG_THREATS = new Set([
  "PHISHING",
  "IMPERSONATION",
  "SCAM",
  "MALWARE_RELATED",
]);

/** Below this, a strong threat verdict contradicts its own score. */
export const THREAT_SCORE_FLOOR = 20;

export type VerifiedReport = {
  report: AnalysisResponse;
  /** Plain-language notes on what the verifier changed, for the limitations. */
  notes: string[];
};

function normalize(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Strip the quotes or brackets an AI often wraps around a quoted value. */
function unwrap(value: string) {
  return value.replace(/^["'`“”‘’<(\[]+|["'`“”‘’>)\].,;:]+$/g, "");
}

/**
 * Everything the provider received, normalized for searching: each value,
 * and each named value as `key=value`, the way an AI condenses facts
 * ("freemail=true, verifiedBrand=null").
 */
function inputCorpus(email: AnalysisEmail, deterministic: DeterministicResult) {
  const parts: string[] = [];
  const scalar = (value: unknown) =>
    value === null || ["string", "number", "boolean"].includes(typeof value);
  const walk = (value: unknown) => {
    if (typeof value === "string") parts.push(value);
    else if (typeof value === "number" || typeof value === "boolean")
      parts.push(String(value));
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object")
      for (const [key, item] of Object.entries(value)) {
        if (scalar(item)) parts.push(`${key}=${String(item)}`);
        else if (Array.isArray(item) && item.every(scalar))
          parts.push(`${key}=${item.map(String).join(", ")}`);
        walk(item);
      }
  };
  walk(buildProviderInput(email, deterministic));
  // A NUL separator keeps a quote from matching across two separate values.
  return parts.map(normalize).join("\u0000");
}

/**
 * A quote counts as found when every meaningful piece of it appears in the
 * input. AIs often join real fragments ("spf=pass ...; dmarc=pass ...") or
 * list facts with commas; each piece must still be real.
 */
function quoteFound(quote: string, corpus: string) {
  const pieces = normalize(unwrap(quote.trim()))
    .split(/\s*(?:[;,]|\.\.\.|…)\s*/)
    .map((piece) => unwrap(piece))
    .filter((piece) => piece.length >= 3);
  return pieces.length > 0 && pieces.every((piece) => corpus.includes(piece));
}

/**
 * Checks an AI answer against the input it was given, before scoring
 * (Task C4). The AI never decides alone: evidence it cannot show in the
 * input is dropped, and a self-contradictory answer becomes UNCERTAIN, which
 * the scorer treats as weak. Applies to every provider.
 */
export function verifyAiReport(
  report: AnalysisResponse,
  email: AnalysisEmail,
  deterministic: DeterministicResult,
): VerifiedReport {
  const headersOnly = email.contentScope === "HEADERS_ONLY";
  const corpus = inputCorpus(email, deterministic);
  const notes: string[] = [];

  let outOfScope = 0;
  let notFound = 0;
  const observedEvidence = report.observedEvidence.filter((item) => {
    if (headersOnly && CONTENT_SOURCES.has(item.source)) {
      outOfScope++;
      return false;
    }
    if (!quoteFound(item.exactValue, corpus)) {
      notFound++;
      return false;
    }
    return true;
  });
  if (outOfScope)
    notes.push(
      `${outOfScope} AI evidence item${outOfScope === 1 ? " was" : "s were"} removed because ${outOfScope === 1 ? "it refers" : "they refer"} to the body, links, or attachments, which were not read in header-only mode.`,
    );
  if (notFound)
    notes.push(
      `${notFound} AI evidence item${notFound === 1 ? " was" : "s were"} removed because the quoted text was not found in the analyzed message.`,
    );

  let { classification, confidence, humanReviewRecommended } = report;
  const score = report.estimatedRiskScore;

  const contradiction =
    (classification === "LEGITIMATE" && score >= 40) ||
    (STRONG_THREATS.has(classification) && score < THREAT_SCORE_FLOOR);
  if (contradiction) {
    notes.push(
      `The AI answer contradicted itself (${classification.replaceAll("_", " ").toLowerCase()} with a risk score of ${score}), so it was treated as uncertain.`,
    );
    classification = "UNCERTAIN";
    confidence = "LOW";
    humanReviewRecommended = true;
  }

  // A confident threat verdict must rest on something real: a quote the
  // verifier found, or one of MailShield's own rule findings.
  const supported =
    observedEvidence.length > 0 ||
    deterministic.findings.some((item) => item.severity !== "LOW");
  if (
    !contradiction &&
    isThreatClassification(classification) &&
    classification !== "UNCERTAIN" &&
    confidence !== "LOW" &&
    !supported
  ) {
    notes.push(
      "The AI threat verdict had no verifiable evidence, so its confidence was lowered.",
    );
    confidence = "LOW";
    humanReviewRecommended = true;
  }

  return {
    report: {
      ...report,
      classification,
      confidence,
      humanReviewRecommended,
      // The AI's own severity label must agree with its score.
      severity: severityForScore(score),
      observedEvidence,
    },
    notes,
  };
}
