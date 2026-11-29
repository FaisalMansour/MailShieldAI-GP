import "server-only";
import {
  numericRate,
  ResponsesAnalysisProvider,
  type AnalysisProvider,
} from "./provider-core";
import {
  analysisProviderConfigured,
  selectedAnalysisProvider,
} from "./provider-config";

export type { AnalysisProvider, ProviderResult } from "./provider-core";

export class OpenAIAnalysisProvider extends ResponsesAnalysisProvider {
  constructor() {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    const model = process.env.OPENAI_MODEL?.trim();
    if (!apiKey || !model) throw new Error("AI_NOT_CONFIGURED");
    super({
      providerName: "openai",
      apiKey,
      model,
      inputRate: numericRate(
        process.env.OPENAI_INPUT_USD_PER_MILLION,
        model === "gpt-6-luna" ? 0.1 : undefined,
      ),
      outputRate: numericRate(
        process.env.OPENAI_OUTPUT_USD_PER_MILLION,
        model === "gpt-6-luna" ? 0.5 : undefined,
      ),
    });
  }
}

export class DeepSeekAnalysisProvider extends ResponsesAnalysisProvider {
  constructor() {
    const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
    const model = process.env.DEEPSEEK_MODEL?.trim();
    if (!apiKey || !model) throw new Error("AI_NOT_CONFIGURED");
    const knownPeakRates =
      model === "deepseek-flash"
        ? { input: 0.3, output: 1.2 }
        : model === "deepseek-v4-pro"
          ? { input: 1.32, output: 3.96 }
          : null;
    super({
      providerName: "deepseek",
      apiKey,
      model,
      baseURL:
        process.env.DEEPSEEK_BASE_URL?.trim() || "https://api.deepseek.com",
      inputRate: numericRate(
        process.env.DEEPSEEK_INPUT_USD_PER_MILLION,
        knownPeakRates?.input,
      ),
      outputRate: numericRate(
        process.env.DEEPSEEK_OUTPUT_USD_PER_MILLION,
        knownPeakRates?.output,
      ),
    });
  }
}

export function createAnalysisProvider(): AnalysisProvider {
  if (!analysisProviderConfigured()) throw new Error("AI_NOT_CONFIGURED");
  return selectedAnalysisProvider() === "deepseek"
    ? new DeepSeekAnalysisProvider()
    : new OpenAIAnalysisProvider();
}
