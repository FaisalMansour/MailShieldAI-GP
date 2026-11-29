import type { AnalysisEmail } from "./types";
import type { AiVerdictInput } from "./scoring";

/** One case of evaluation/header-only-cases.json. */
export type HeaderCase = {
  id: string;
  group: "legitimate" | "threat";
  expectedClass: string;
  /** Legitimate: the exact band. Threat: the minimum band. */
  expectedBand: "LOW" | "MEDIUM" | "HIGH";
  expectTrust?: string;
  expectFindings?: string[];
  email: {
    sender: string | null;
    replyTo: string | null;
    subject: string | null;
    gmailLabels: string[];
    headers: Record<string, string | null>;
  };
  /** A plausible, correct AI answer, used when no live provider runs. */
  referenceAi: AiVerdictInput;
};

export type HeaderDataset = {
  name: string;
  version: string;
  description: string;
  license: string;
  cases: HeaderCase[];
};

/** The email exactly as Gmail header-only monitoring would hand it to analysis. */
export function headerCaseEmail(item: HeaderCase): AnalysisEmail {
  return {
    contentScope: "HEADERS_ONLY",
    source: "GMAIL",
    gmailLabels: item.email.gmailLabels,
    sender: item.email.sender,
    replyTo: item.email.replyTo,
    subject: item.email.subject,
    body: "",
    links: [],
    attachments: [],
    headers: item.email.headers,
  };
}

const BAND_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;

export type HeaderRunRow = {
  id: string;
  group: HeaderCase["group"];
  expectedClass: string;
  expectedBand: HeaderCase["expectedBand"];
  predictedClass: string | null;
  score: number | null;
  severity: "LOW" | "MEDIUM" | "HIGH" | null;
};

/** True when the case met its expectation (legitimate: exact band; threat: at least the band). */
export function rowPassed(row: HeaderRunRow) {
  if (!row.severity) return false;
  return row.group === "legitimate"
    ? row.severity === row.expectedBand
    : BAND_ORDER[row.severity] >= BAND_ORDER[row.expectedBand];
}

export function headerRunMetrics(rows: HeaderRunRow[]) {
  const legit = rows.filter((row) => row.group === "legitimate");
  const threats = rows.filter((row) => row.group === "threat");
  const completed = rows.filter((row) => row.severity);
  const mean = (items: HeaderRunRow[]) => {
    const scores = items
      .map((row) => row.score)
      .filter((score): score is number => score !== null);
    return scores.length
      ? Math.round(
          scores.reduce((sum, value) => sum + value, 0) / scores.length,
        )
      : null;
  };
  const falsePositives = legit.filter(
    (row) => row.severity && row.severity !== "LOW",
  );
  const detected = threats.filter(
    (row) => row.severity && row.severity !== "LOW",
  );
  const expectedHigh = threats.filter((row) => row.expectedBand === "HIGH");
  return {
    cases: rows.length,
    failedOrInvalid: rows.length - completed.length,
    /** Legitimate mail scored MEDIUM or HIGH. */
    falsePositiveRate: legit.length ? falsePositives.length / legit.length : 0,
    falsePositives: falsePositives.map((row) => row.id),
    /** Threats scored at least MEDIUM. */
    threatRecall: threats.length ? detected.length / threats.length : 0,
    missedThreats: threats
      .filter((row) => !row.severity || row.severity === "LOW")
      .map((row) => row.id),
    /** Threats expected HIGH that reached HIGH. */
    highRecall: expectedHigh.length
      ? expectedHigh.filter((row) => row.severity === "HIGH").length /
        expectedHigh.length
      : 0,
    classAccuracy: completed.length
      ? completed.filter((row) => row.predictedClass === row.expectedClass)
          .length / completed.length
      : 0,
    meanScoreLegitimate: mean(legit),
    meanScoreThreat: mean(threats),
    passed: rows.filter(rowPassed).length,
  };
}
