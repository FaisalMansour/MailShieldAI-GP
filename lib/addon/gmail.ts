import type { gmail_v1 } from "googleapis";
import { METADATA_HEADERS } from "../gmail/parser";

/**
 * Gmail access for the add-on. Rule 4: one message, by its ID, with
 * messages.get. This file has no list, thread, history or write call, and
 * tests assert that it never gains one.
 */
const MESSAGES_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Pick<Response, "ok" | "status" | "json">>;

export type AddonTokens = {
  userOAuthToken: string | null;
  messageToken: string | null;
};

function gmailHeaders(tokens: AddonTokens) {
  if (!tokens.userOAuthToken || !tokens.messageToken)
    throw new Error("ADDON_TOKEN_MISSING");
  return {
    authorization: `Bearer ${tokens.userOAuthToken}`,
    "x-goog-gmail-access-token": tokens.messageToken,
  };
}

function messageUrl(
  messageId: string,
  format: "metadata" | "full" | "minimal",
) {
  if (!/^[0-9a-f]{6,24}$/.test(messageId)) throw new Error("ADDON_BAD_MESSAGE");
  const query = new URLSearchParams({ format });
  if (format === "metadata")
    for (const name of METADATA_HEADERS) query.append("metadataHeaders", name);
  return `${MESSAGES_URL}${messageId}?${query}`;
}

/**
 * Fetches the open message. "metadata" for the warning panel's header check,
 * "full" only for a deep check the user started.
 */
export async function getOpenMessage(
  tokens: AddonTokens,
  messageId: string,
  format: "metadata" | "full",
  fetchImpl: FetchLike = fetch,
): Promise<gmail_v1.Schema$Message> {
  const response = await fetchImpl(messageUrl(messageId, format), {
    method: "GET",
    headers: gmailHeaders(tokens),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401 || response.status === 403)
    throw new Error("ADDON_GMAIL_PERMISSION");
  if (!response.ok) throw new Error("ADDON_GMAIL_FAILED");
  const message = (await response.json()) as gmail_v1.Schema$Message;
  if (message.id !== messageId) throw new Error("ADDON_GMAIL_FAILED");
  return message;
}

/**
 * Phase 0 check 5 only. Tries another message ID with the per-message token
 * and returns just the HTTP status (format=minimal, response body ignored).
 * Expected: Google refuses it.
 */
export async function probeMessageStatus(
  tokens: AddonTokens,
  messageId: string,
  fetchImpl: FetchLike = fetch,
) {
  const response = await fetchImpl(messageUrl(messageId, "minimal"), {
    method: "GET",
    headers: gmailHeaders(tokens),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  return response.status;
}

/**
 * Revokes the add-on's grant with the event's user OAuth token. The add-on
 * has its own Google Cloud project, so this never touches the website's
 * monitoring grant (rule 7). Returns false on any failure; callers must not
 * claim deep check is off unless this returns true.
 */
export async function revokeAddonGrant(
  userOAuthToken: string | null,
  fetchImpl: FetchLike = fetch,
) {
  if (!userOAuthToken) return false;
  try {
    const response = await fetchImpl(REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: userOAuthToken }).toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
