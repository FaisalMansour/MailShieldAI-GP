import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { analysisPolicyError } from "@/lib/analysis/policy";
import { analysisProviderConfigured } from "@/lib/analysis/provider-config";
import { dailyUsage } from "@/lib/analysis/analyze";
import { beginDeepCheckOAuth, OAUTH_COOKIE } from "@/lib/gmail/oauth";
import { deepCheckTarget } from "@/lib/gmail/deep-check";
import { requireUserForMutation } from "@/lib/route-helpers";
import { appOrigin } from "@/lib/server-env";

const KNOWN = new Set([
  "DEEP_CHECK_AGREEMENT_REQUIRED",
  "DEEP_CHECK_NOT_AVAILABLE",
  "GMAIL_NOT_CONNECTED",
  "ANALYSIS_CONSENT_REQUIRED",
  "AI_NOT_CONFIGURED",
  "DAILY_ANALYSIS_LIMIT_REACHED",
]);

function back(emailId: string, notice: string) {
  return NextResponse.redirect(
    new URL(
      `/emails/${encodeURIComponent(emailId)}?notice=${notice}`,
      appOrigin(),
    ),
    303,
  );
}

/**
 * Starts a deep check after the user ticks the agreement and presses Allow.
 * Redirects to Google for one-time, read-only access to that single email.
 */
export async function POST(request: Request) {
  let emailId = "";
  try {
    const user = await requireUserForMutation(request);
    const form = await request.formData();
    emailId = String(form.get("emailId") || "");
    if (!emailId) throw new Error("EMAIL_NOT_FOUND");
    if (form.get("agree") !== "yes")
      throw new Error("DEEP_CHECK_AGREEMENT_REQUIRED");
    const target = await deepCheckTarget(user.id, emailId);
    const [settings, used] = await Promise.all([
      prisma.user.findUnique({
        where: { id: user.id },
        select: { analysisEnabled: true, dailyAnalysisLimit: true },
      }),
      dailyUsage(user.id),
    ]);
    const policyError = analysisPolicyError({
      consentEnabled: Boolean(settings?.analysisEnabled),
      providerConfigured: analysisProviderConfigured(),
      usedToday: used._sum.analyzedMessages || 0,
      dailyLimit: settings?.dailyAnalysisLimit || 0,
    });
    if (policyError) throw new Error(policyError);
    const { url, cookie } = beginDeepCheckOAuth(
      user.id,
      target.emailId,
      target.mailbox,
    );
    const response = NextResponse.redirect(url, 303);
    response.cookies.set(OAUTH_COOKIE, cookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/gmail",
      maxAge: 600,
    });
    return response;
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (!emailId || code === "EMAIL_NOT_FOUND" || code === "AUTH_REQUIRED")
      return NextResponse.redirect(
        new URL("/?notice=operation-failed", appOrigin()),
        303,
      );
    return back(
      emailId,
      KNOWN.has(code)
        ? code.toLowerCase().replaceAll("_", "-")
        : "deep-check-failed",
    );
  }
}
