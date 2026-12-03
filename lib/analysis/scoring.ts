import type {
  DeterministicFindingData,
  FindingSeverity,
  TrustSignal,
} from "./types";

const POINTS: Record<FindingSeverity, number> = { LOW: 4, MEDIUM: 9, HIGH: 16 };

/** Maximum risk points from rule findings. */
export const RISK_POINTS_CAP = 40;
/** Maximum points trust signals can subtract. */
export const TRUST_POINTS_CAP = 25;
/** Most an unbacked AI answer (no concrete risk evidence) can add. */
export const UNBACKED_AI_CAP = 22;
/** Final score ceiling for a verified brand with no risk indicators. */
export const VERIFIED_SENDER_CAP = 15;
/** Verified-brand credit when a concrete risk finding is also present. */
export const VERIFIED_BRAND_WITH_RISK_POINTS = 5;

export function deterministicContribution(
  findings: DeterministicFindingData[],
) {
  return Math.min(
    RISK_POINTS_CAP,
    findings.reduce((sum, item) => sum + POINTS[item.severity], 0),
  );
}

/**
 * hybrid-1.0.0, kept only to document and test the old behavior: an AI that
 * hedged at 70 on a real Google email produced 53 (MEDIUM) with no evidence.
 */
export function legacyFinalRiskScore(
  aiScore: number,
  deterministicPoints: number,
) {
  const boundedAi = Math.max(0, Math.min(100, Math.round(aiScore)));
  const boundedDeterministic = Math.max(
    0,
    Math.min(40, Math.round(deterministicPoints)),
  );
  return Math.max(
    0,
    Math.min(100, Math.round(boundedAi * 0.75 + boundedDeterministic)),
  );
}

export type AiVerdictInput = {
  classification: string;
  estimatedRiskScore: number;
  confidence: "LOW" | "MEDIUM" | "HIGH";
};

export type Verdict = {
  score: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  aiPoints: number;
  riskPoints: number;
  trustPoints: number;
  /** True when the AI score counted fully because concrete evidence backed it. */
  aiBacked: boolean;
  /** Trust signals that were actually applied. */
  appliedTrust: TrustSignal[];
  gate: "VERIFIED_SENDER" | null;
};

function hasConcreteRisk(findings: DeterministicFindingData[]) {
  return findings.some((item) => item.severity !== "LOW");
}

/**
 * hybrid-2.0.0 (2.1.0 adds the verifier in ./verify, run before this). The same rules apply to every AI provider.
 *
 * 1. Risk points from MEDIUM/HIGH/LOW rule findings add (capped at 40).
 * 2. Trust points subtract (capped at 25). Authentication proves identity,
 *    not intent: with a concrete risk finding, aligned-authentication trust
 *    is dropped (attackers pass DMARC on domains they own) and verified-brand
 *    trust shrinks to 5 (real services deliver content written by anyone).
 * 3. Uncertainty lowers confidence, never raises risk: the AI score counts in
 *    full only when backed by a concrete rule finding or by a threat verdict
 *    the AI is at least moderately confident in. Otherwise it adds at most 22.
 * 4. Gate: a verified brand with no concrete risk finding and no confident
 *    threat verdict is capped at 15 (LOW).
 */
export function computeVerdict(input: {
  ai: AiVerdictInput;
  findings: DeterministicFindingData[];
  trustSignals: TrustSignal[];
}): Verdict {
  const { ai, findings } = input;
  const concreteRisk = hasConcreteRisk(findings);
  const confidentThreat =
    isThreatClassification(ai.classification) &&
    ai.classification !== "UNCERTAIN" &&
    ai.confidence !== "LOW";
  const aiBacked = concreteRisk || confidentThreat;
  const boundedAi = Math.max(
    0,
    Math.min(100, Math.round(ai.estimatedRiskScore)),
  );
  const fullAi = boundedAi * 0.75;
  const aiPoints = aiBacked ? fullAi : Math.min(fullAi, UNBACKED_AI_CAP);
  const riskPoints = deterministicContribution(findings);
  const appliedTrust = input.trustSignals.flatMap((signal): TrustSignal[] => {
    if (signal.signalId === "trust.aligned_authentication")
      return concreteRisk ? [] : [signal];
    if (signal.signalId !== "trust.verified_brand") return [];
    if (!concreteRisk) return [signal];
    // Real services deliver content written by anyone (Drive shares, PayPal
    // invoices, DocuSign envelopes). With concrete risk evidence, the brand
    // only proves who delivered the message, not who wrote it.
    return [
      {
        ...signal,
        points: VERIFIED_BRAND_WITH_RISK_POINTS,
        explanation: `${signal.explanation} Reduced: a risk indicator is present, and real services can deliver content written by anyone.`,
      },
    ];
  });
  const trustPoints = Math.min(
    TRUST_POINTS_CAP,
    appliedTrust.reduce((sum, signal) => sum + signal.points, 0),
  );
  let score = Math.max(
    0,
    Math.min(100, Math.round(aiPoints + riskPoints - trustPoints)),
  );
  const gateApplies =
    appliedTrust.some((signal) => signal.signalId === "trust.verified_brand") &&
    !concreteRisk &&
    !(confidentThreat && ai.confidence === "HIGH");
  if (gateApplies) score = Math.min(score, VERIFIED_SENDER_CAP);
  return {
    score,
    severity: severityForScore(score),
    aiPoints: Math.round(aiPoints),
    riskPoints,
    trustPoints,
    aiBacked,
    appliedTrust,
    gate: gateApplies ? "VERIFIED_SENDER" : null,
  };
}

export function severityForScore(score: number) {
  if (score >= 70) return "HIGH" as const;
  if (score >= 40) return "MEDIUM" as const;
  return "LOW" as const;
}

export function isThreatClassification(value: string) {
  return !["LEGITIMATE", "SPAM"].includes(value);
}
