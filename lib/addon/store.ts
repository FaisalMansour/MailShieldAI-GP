import "server-only";
import { prisma } from "../db";
import { analyzeStoredEmail, dailyUsage } from "../analysis/analyze";
import { analysisPolicyError } from "../analysis/policy";
import { analysisProviderConfigured } from "../analysis/provider-config";
import { isInconclusiveHeaderCheck } from "../analysis/inconclusive";
import { importAddonMessage } from "../gmail/sync";
import type { AddonDeps, StoredAddonEmail } from "./actions";
import type { AddonConfig } from "./config";
import type { PanelReport, RiskWord } from "./cards";

const riskWords: Record<string, RiskWord> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};
const scopeWords: Record<string, PanelReport["scope"]> = {
  HEADERS_ONLY: "Headers only",
  DEEP_CHECK: "Deep check",
};

function verdictWords(classification: string) {
  const words = classification.replaceAll("_", " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

async function findEmail(
  userId: string,
  connectionId: string,
  gmailMessageId: string,
): Promise<StoredAddonEmail | null> {
  const email = await prisma.storedEmail.findFirst({
    where: {
      userId,
      gmailConnectionId: connectionId,
      gmailMessageId,
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      reports: {
        orderBy: { version: "desc" },
        take: 1,
        select: {
          severity: true,
          finalScore: true,
          classification: true,
          overview: true,
          analysisScope: true,
          findings: { select: { severity: true, explanation: true } },
        },
      },
    },
  });
  if (!email) return null;
  const report = email.reports[0];
  if (!report) return { id: email.id, report: null };
  const order = { HIGH: 0, MEDIUM: 1, LOW: 2 } as Record<string, number>;
  return {
    id: email.id,
    report: {
      risk: isInconclusiveHeaderCheck(report, report.findings)
        ? "Inconclusive"
        : riskWords[report.severity],
      score: report.finalScore,
      verdict: verdictWords(report.classification),
      overview: report.overview.slice(0, 400),
      findings: [...report.findings]
        .sort((a, b) => order[a.severity] - order[b.severity])
        .slice(0, 3)
        .map((item) => item.explanation),
      scope: scopeWords[report.analysisScope] || "Full message",
    },
  };
}

async function analysisBlocked(userId: string) {
  const [user, used] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { analysisEnabled: true, dailyAnalysisLimit: true },
    }),
    dailyUsage(userId),
  ]);
  if (!user) return "AUTH_REQUIRED";
  return analysisPolicyError({
    consentEnabled: user.analysisEnabled,
    providerConfigured: analysisProviderConfigured(),
    usedToday: used._sum.analyzedMessages || 0,
    dailyLimit: user.dailyAnalysisLimit,
  });
}

/** Production wiring for handleAddonEvent. */
export function addonDeps(config: AddonConfig): AddonDeps {
  return {
    appUrl: config.appUrl,
    endpoint: config.endpoint,
    probeEnabled: config.probeEnabled,
    fetch,
    now: () => new Date(),
    async findConnectionByMailbox(email) {
      return prisma.gmailConnection.findFirst({
        where: { mailboxEmail: { equals: email, mode: "insensitive" } },
        select: {
          id: true,
          userId: true,
          mailboxEmail: true,
          status: true,
          grantedScopes: true,
          monitoringError: true,
        },
      });
    },
    findEmail,
    importHeaders: importAddonMessage,
    analysisBlocked,
    async analyze(userId, emailId, deepCheck) {
      // Same pipeline as the website: verifier, scoring, consent and limits.
      await analyzeStoredEmail(userId, emailId, {
        reanalyze: Boolean(deepCheck),
        deepCheck,
      });
    },
    async getAutoRevoke(userId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { addonAutoRevoke: true },
      });
      return user?.addonAutoRevoke ?? true;
    },
    async setAutoRevoke(userId, value) {
      await prisma.user.update({
        where: { id: userId },
        data: { addonAutoRevoke: value },
      });
    },
    async getRevokedAt(userId) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { addonRevokedAt: true },
      });
      return user?.addonRevokedAt ?? null;
    },
    async setRevokedAt(userId, value) {
      await prisma.user.update({
        where: { id: userId },
        data: { addonRevokedAt: value },
      });
    },
  };
}
