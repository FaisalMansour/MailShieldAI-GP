import "server-only";
import { google } from "googleapis";
import type { Credentials } from "google-auth-library";
import { prisma } from "../db";
import { assertMailboxMatches, assertOwner } from "../authorization";
import { analyzeStoredEmail } from "../analysis/analyze";
import { oauthClient } from "./oauth";
import { parseGmailMessage } from "./parser";
import { deepCheckScopeError } from "./scopes";
import { syncEmailLabel } from "./labels";

/** Loads a Gmail email that the user may deep check, or throws. */
export async function deepCheckTarget(userId: string, emailId: string) {
  const email = await prisma.storedEmail.findFirst({
    where: { id: emailId, userId, expiresAt: { gt: new Date() } },
    select: {
      id: true,
      userId: true,
      source: true,
      gmailMessageId: true,
      gmailConnection: true,
    },
  });
  if (!email) throw new Error("EMAIL_NOT_FOUND");
  assertOwner(email.userId, userId);
  if (
    email.source !== "GMAIL" ||
    !email.gmailMessageId ||
    !email.gmailConnection
  )
    throw new Error("DEEP_CHECK_NOT_AVAILABLE");
  if (email.gmailConnection.status !== "CONNECTED")
    throw new Error("GMAIL_NOT_CONNECTED");
  return {
    emailId: email.id,
    gmailMessageId: email.gmailMessageId,
    mailbox: email.gmailConnection.mailboxEmail,
  };
}

/**
 * Runs one deep check with a one-time read token:
 * 1. Exchanges the OAuth code for an online-only token (no refresh token).
 * 2. Reads exactly one message, the one the user approved.
 * 3. Analyzes it in memory. The body is never written to the database.
 * 4. Drops the token. It is never persisted and expires on its own.
 */
export async function runDeepCheck(input: {
  userId: string;
  signedInEmail: string | null | undefined;
  emailId: string;
  consentAt: Date;
  code: string;
  verifier: string;
}) {
  const target = await deepCheckTarget(input.userId, input.emailId);
  const client = oauthClient();
  let tokens: Credentials | null = null;
  try {
    tokens = (
      await client.getToken({ code: input.code, codeVerifier: input.verifier })
    ).tokens;
    const scopeError = deepCheckScopeError(tokens.scope);
    if (scopeError) throw new Error(scopeError);
    // Use only the short-lived access token, even if Google returned more.
    client.setCredentials({ access_token: tokens.access_token });
    const gmail = google.gmail({ version: "v1", auth: client });
    const profile = await gmail.users.getProfile({ userId: "me" });
    const mailbox = profile.data.emailAddress;
    if (!mailbox) throw new Error("MAILBOX_UNKNOWN");
    assertMailboxMatches(input.signedInEmail, mailbox);
    assertMailboxMatches(target.mailbox, mailbox);
    const message = await gmail.users.messages.get({
      userId: "me",
      id: target.gmailMessageId,
      format: "full",
    });
    const parsed = parseGmailMessage(message.data);
    const report = await analyzeStoredEmail(input.userId, target.emailId, {
      reanalyze: true,
      deepCheck: {
        body: parsed.plainTextBody,
        links: parsed.extractedLinks,
        attachments: parsed.attachments,
        headers: parsed.selectedHeaders,
        consentAt: input.consentAt,
      },
    });
    await syncEmailLabel(input.userId, target.emailId).catch(() => {});
    return report;
  } finally {
    client.setCredentials({});
    tokens = null;
  }
}
