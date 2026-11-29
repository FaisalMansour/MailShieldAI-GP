import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { revokeConnectionToken } from "@/lib/gmail/client";
import { disconnectedCredentialState } from "@/lib/data-controls";
import { disableMonitoring } from "@/lib/gmail/monitor";
import { beginOAuth, OAUTH_COOKIE } from "@/lib/gmail/oauth";
import { operationError, requireUserForMutation } from "@/lib/route-helpers";

/**
 * Revoke and reconnect: removes an older, broader Gmail grant (readonly or
 * modify) at Google, then starts a fresh header-only connect. Revoking the
 * whole grant is intended here; it is the only way to drop the old scopes.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUserForMutation(request);
    const connection = await prisma.gmailConnection.findUnique({
      where: { userId: user.id },
    });
    if (connection) {
      if (connection.monitoringEnabled) await disableMonitoring(user.id);
      await revokeConnectionToken(connection);
      await prisma.gmailConnection.update({
        where: { id: connection.id },
        data: disconnectedCredentialState(),
      });
    }
    const { url, cookie } = beginOAuth(user.id);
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
    return operationError(request, error);
  }
}
