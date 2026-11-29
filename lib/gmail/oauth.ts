import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { google } from "googleapis";
import { CodeChallengeMethod } from "google-auth-library";
import { appOrigin, requireEnv } from "../server-env";
import { decryptSecret, encryptSecret, safeEqual } from "../token-crypto";
import { GMAIL_METADATA_SCOPE, GMAIL_READONLY_SCOPE } from "./scopes";

export { GMAIL_METADATA_SCOPE, GMAIL_READONLY_SCOPE } from "./scopes";
/** Monitoring connection scope: message headers only, never message bodies. */
export const GMAIL_SCOPE = GMAIL_METADATA_SCOPE;
export const OAUTH_COOKIE = "mailshield_gmail_oauth";
export interface OAuthCookie {
  userId: string;
  state: string;
  verifier: string;
  expiresAt: number;
  /** Present only for a one-time, user-approved deep check of a single email. */
  deepCheck?: { emailId: string; consentAt: number };
}
export function oauthClient() {
  return new google.auth.OAuth2(
    requireEnv("GOOGLE_CLIENT_ID"),
    requireEnv("GOOGLE_CLIENT_SECRET"),
    `${appOrigin()}/api/gmail/callback`,
  );
}
function pkce() {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { state, verifier, challenge };
}
/**
 * Header-only monitoring connection.
 * include_granted_scopes false: the token carries only gmail.metadata, even if
 * the user granted gmail.readonly to MailShield earlier for a deep check.
 */
export function beginOAuth(userId: string) {
  const { state, verifier, challenge } = pkce();
  const payload: OAuthCookie = {
    userId,
    state,
    verifier,
    expiresAt: Date.now() + 10 * 60_000,
  };
  const url = oauthClient().generateAuthUrl({
    access_type: "offline",
    scope: [GMAIL_METADATA_SCOPE],
    include_granted_scopes: false,
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });
  return { url, cookie: encryptSecret(JSON.stringify(payload)) };
}
/**
 * One-time read access for a single deep check.
 * - access_type "online": Google issues no refresh token, so the grant cannot
 *   be renewed and the access token expires on its own (at most one hour).
 * - include_granted_scopes false: the token carries only gmail.readonly and is
 *   kept separate from the long-lived header-only monitoring token.
 * The token is never written to the database or cookies.
 */
export function beginDeepCheckOAuth(
  userId: string,
  emailId: string,
  mailbox: string,
) {
  const { state, verifier, challenge } = pkce();
  const payload: OAuthCookie = {
    userId,
    state,
    verifier,
    expiresAt: Date.now() + 10 * 60_000,
    deepCheck: { emailId, consentAt: Date.now() },
  };
  const url = oauthClient().generateAuthUrl({
    access_type: "online",
    scope: [GMAIL_READONLY_SCOPE],
    include_granted_scopes: false,
    prompt: "consent",
    login_hint: mailbox,
    state,
    code_challenge: challenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });
  return { url, cookie: encryptSecret(JSON.stringify(payload)) };
}
export function readOAuthCookie(value: string | undefined, state: string) {
  if (!value) throw new Error("OAUTH_STATE_MISSING");
  const payload = JSON.parse(decryptSecret(value)) as OAuthCookie;
  if (payload.expiresAt < Date.now() || !safeEqual(payload.state, state))
    throw new Error("OAUTH_STATE_INVALID");
  return payload;
}
