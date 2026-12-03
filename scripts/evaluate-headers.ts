/**
 * Live accuracy check for header-only analysis.
 *
 *   npx tsx scripts/evaluate-headers.ts              # one pass over all cases
 *   npx tsx scripts/evaluate-headers.ts --repeat 3   # 3 passes: score stability
 *   npx tsx scripts/evaluate-headers.ts --reference  # no API calls; reference answers
 *
 * Uses exactly the production provider input, prompt, schema, and scoring
 * (lib/analysis/provider-core.ts and computeVerdict). Prints results only;
 * writes nothing to the database. A live run costs API credits.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { config } from "dotenv";
import { runDeterministicChecks } from "../lib/analysis/deterministic";
import { computeVerdict, type AiVerdictInput } from "../lib/analysis/scoring";
import { verifyAiReport } from "../lib/analysis/verify";
import {
  numericRate,
  ResponsesAnalysisProvider,
} from "../lib/analysis/provider-core";
import {
  analysisProviderConfigured,
  configuredModelIdentifier,
  selectedAnalysisProvider,
} from "../lib/analysis/provider-config";
import {
  headerCaseEmail,
  headerRunMetrics,
  rowPassed,
  type HeaderDataset,
  type HeaderRunRow,
} from "../lib/analysis/header-dataset";
import {
  CHECK_VERSION,
  PROMPT_VERSION,
  SCORING_VERSION,
} from "../lib/analysis/types";

config({ path: ".env.local" });

function providerFromEnv() {
  const name = selectedAnalysisProvider();
  if (!analysisProviderConfigured() || !name)
    throw new Error("Configure AI_PROVIDER and its API key and model first.");
  return name === "deepseek"
    ? new ResponsesAnalysisProvider({
        providerName: "deepseek",
        apiKey: process.env.DEEPSEEK_API_KEY!.trim(),
        model: process.env.DEEPSEEK_MODEL!.trim(),
        baseURL:
          process.env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com",
        inputRate: numericRate(process.env.DEEPSEEK_INPUT_USD_PER_MILLION),
        outputRate: numericRate(process.env.DEEPSEEK_OUTPUT_USD_PER_MILLION),
      })
    : new ResponsesAnalysisProvider({
        providerName: "openai",
        apiKey: process.env.OPENAI_API_KEY!.trim(),
        model: process.env.OPENAI_MODEL!.trim(),
        inputRate: numericRate(process.env.OPENAI_INPUT_USD_PER_MILLION),
        outputRate: numericRate(process.env.OPENAI_OUTPUT_USD_PER_MILLION),
      });
}

async function main() {
  const args = process.argv.slice(2);
  const reference = args.includes("--reference");
  const repeatIndex = args.indexOf("--repeat");
  const repeat =
    repeatIndex >= 0
      ? Math.max(1, Math.min(5, Number(args[repeatIndex + 1]) || 1))
      : 1;
  const dataset = JSON.parse(
    await readFile(resolve("evaluation/header-only-cases.json"), "utf8"),
  ) as HeaderDataset;
  const provider = reference ? null : providerFromEnv();
  const model = reference ? "reference-answers" : configuredModelIdentifier();
  console.log(
    `Dataset ${dataset.name}@${dataset.version} · ${dataset.cases.length} cases × ${repeat} · ${model} · ${CHECK_VERSION} · ${PROMPT_VERSION} · ${SCORING_VERSION}\n`,
  );

  const allRows: HeaderRunRow[] = [];
  const scoresByCase = new Map<string, number[]>();
  const latencies: number[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let costMicros = 0;
  for (let pass = 0; pass < repeat; pass++) {
    for (const item of dataset.cases) {
      const email = headerCaseEmail(item);
      const deterministic = runDeterministicChecks(email);
      let answer: AiVerdictInput | null = null;
      const started = performance.now();
      try {
        if (provider) {
          const result = await provider.analyze(email, deterministic);
          answer = verifyAiReport(result.report, email, deterministic).report;
          inputTokens += result.inputTokens || 0;
          outputTokens += result.outputTokens || 0;
          costMicros += result.estimatedCostMicros || 0;
        } else answer = item.referenceAi;
      } catch {
        answer = null;
      }
      latencies.push(performance.now() - started);
      const verdict = answer
        ? computeVerdict({
            ai: answer,
            findings: deterministic.findings,
            trustSignals: deterministic.trustSignals,
          })
        : null;
      const row: HeaderRunRow = {
        id: item.id,
        group: item.group,
        expectedClass: item.expectedClass,
        expectedBand: item.expectedBand,
        predictedClass: answer?.classification ?? null,
        score: verdict?.score ?? null,
        severity: verdict?.severity ?? null,
      };
      allRows.push(row);
      if (verdict)
        scoresByCase.set(item.id, [
          ...(scoresByCase.get(item.id) || []),
          verdict.score,
        ]);
      if (pass === 0)
        console.log(
          `${rowPassed(row) ? "PASS" : "FAIL"}  ${item.id.padEnd(40)} ${String(row.severity).padEnd(6)} ${String(row.score).padStart(3)}  AI: ${answer ? `${answer.classification} ${answer.estimatedRiskScore} (${answer.confidence})` : "invalid/failed"}${verdict?.gate ? "  [verified-sender cap]" : ""}`,
        );
    }
  }
  const spreads = [...scoresByCase.values()].map(
    (scores) => Math.max(...scores) - Math.min(...scores),
  );
  const metrics = headerRunMetrics(allRows);
  console.log(
    "\n" +
      JSON.stringify(
        {
          ...metrics,
          maxScoreSpreadAcrossRepeats: repeat > 1 ? Math.max(...spreads) : null,
          meanLatencyMs: Math.round(
            latencies.reduce((sum, value) => sum + value, 0) / latencies.length,
          ),
          inputTokens,
          outputTokens,
          estimatedCostUsd: costMicros / 1_000_000,
        },
        null,
        2,
      ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Evaluation failed.");
  process.exitCode = 1;
});
