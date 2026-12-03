export const CHECK_VERSION = "checks-1.4.0";
export const PROMPT_VERSION = "email-security-1.2.0";
export const SCORING_VERSION = "hybrid-2.1.0";
export const ANALYSIS_BODY_LIMIT = 24_000;
export const ANALYSIS_BATCH_LIMIT = 50;

export type FindingSeverity = "LOW" | "MEDIUM" | "HIGH";

export type NormalizedLink = {
  url: string;
  visibleText?: string;
};

/**
 * HEADERS_ONLY: only Gmail headers were available; body, links, and
 * attachment names were never read. FULL: complete message content.
 */
export type ContentScope = "HEADERS_ONLY" | "FULL";

export type AnalysisEmail = {
  contentScope?: ContentScope;
  /**
   * Where the message came from. Authentication-Results is trusted only for
   * GMAIL: Gmail adds the top header itself on arrival. EML uploads can carry
   * any header text, so their results stay unverified.
   */
  source?: "GMAIL" | "EML_UPLOAD";
  /** Gmail system labels at import time (INBOX, SPAM, CATEGORY_*, ...). */
  gmailLabels?: string[];
  sender: string | null;
  replyTo: string | null;
  subject: string | null;
  body: string;
  links: NormalizedLink[];
  attachments: { fileName: string; mimeType: string; sizeBytes: number }[];
  headers: Record<string, string | null>;
};

export type DeterministicFindingData = {
  checkId: string;
  severity: FindingSeverity;
  explanation: string;
  supportingValue: string;
  sourceField: string;
  checkVersion: string;
};

export type AuthenticationEvidence = {
  spf: "PASS" | "FAIL" | "UNKNOWN";
  dkim: "PASS" | "FAIL" | "UNKNOWN";
  dmarc: "PASS" | "FAIL" | "UNKNOWN";
  raw: string | null;
  trustLimitation: string;
};

/** Verified facts that lower risk. They never come from the AI. */
export type TrustSignal = {
  signalId: "trust.verified_brand" | "trust.aligned_authentication";
  points: number;
  explanation: string;
  supportingValue: string;
};

export type SenderFacts = {
  fromDomain: string | null;
  fromOrgDomain: string | null;
  replyToOrgDomain: string | null;
  returnPathOrgDomain: string | null;
  freemail: boolean;
  /** Brand whose verified domain list contains the From organizational domain. */
  verifiedBrand: string | null;
  /** Brand named in the display name, if any. */
  displayNameBrand: string | null;
  /** True when the top Authentication-Results came from Gmail (mx.google.com). */
  trustedAuthentication: boolean;
  /** DMARC passed for the From domain, as reported by a trusted Gmail header. */
  dmarcAlignedPass: boolean;
  gmailLabels: string[];
};

export type DeterministicResult = {
  findings: DeterministicFindingData[];
  trustSignals: TrustSignal[];
  senderFacts: SenderFacts;
  urlHostnames: string[];
  ipAddresses: string[];
  authentication: AuthenticationEvidence;
};

export function normalizeStoredLinks(value: unknown): NormalizedLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return [{ url: item }];
    if (
      item &&
      typeof item === "object" &&
      "url" in item &&
      typeof item.url === "string"
    ) {
      return [
        {
          url: item.url,
          visibleText:
            "visibleText" in item && typeof item.visibleText === "string"
              ? item.visibleText
              : undefined,
        },
      ];
    }
    return [];
  });
}
