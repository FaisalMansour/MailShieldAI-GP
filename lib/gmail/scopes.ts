export const GMAIL_METADATA_SCOPE =
  "https://www.googleapis.com/auth/gmail.metadata";
export const GMAIL_READONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";

/**
 * Scopes MailShield never keeps on its long-lived monitoring connection.
 * Older builds requested readonly and modify; a connection that still holds
 * any of these is legacy and must be revoked and reconnected.
 */
export const BROAD_GMAIL_SCOPES = [
  GMAIL_READONLY_SCOPE,
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.insert",
  "https://mail.google.com/",
];

export type ConnectionScopeState = "HEADERS_ONLY" | "LEGACY_BROAD" | "MISSING";

export function scopeList(value: string | null | undefined) {
  return (value || "").split(/\s+/).filter(Boolean);
}

/**
 * HEADERS_ONLY: gmail.metadata and nothing broader, so monitoring may run.
 * LEGACY_BROAD: any broad Gmail scope is present, even alongside metadata.
 * MISSING: no Gmail scope that allows header access.
 */
export function connectionScopeState(
  value: string | null | undefined,
): ConnectionScopeState {
  const scopes = scopeList(value);
  if (scopes.some((scope) => BROAD_GMAIL_SCOPES.includes(scope)))
    return "LEGACY_BROAD";
  return scopes.includes(GMAIL_METADATA_SCOPE) ? "HEADERS_ONLY" : "MISSING";
}

export function hasMonitoringScope(value: string | null | undefined) {
  return connectionScopeState(value) === "HEADERS_ONLY";
}

export function isLegacyBroadConnection(value: string | null | undefined) {
  return connectionScopeState(value) === "LEGACY_BROAD";
}

/** Error code for monitoring and sync on a connection that is not header-only. */
export function monitoringScopeError(value: string | null | undefined) {
  const state = connectionScopeState(value);
  if (state === "LEGACY_BROAD") return "LEGACY_GMAIL_SCOPE";
  if (state === "MISSING") return "GMAIL_SCOPE_NOT_GRANTED";
  return null;
}

/**
 * A deep-check token must carry gmail.readonly and must not carry
 * gmail.metadata: Google rejects format=full on any token that includes the
 * metadata scope, even when a broader read scope is also present.
 */
export function deepCheckScopeError(value: string | null | undefined) {
  const scopes = scopeList(value);
  if (!scopes.includes(GMAIL_READONLY_SCOPE)) return "GMAIL_SCOPE_NOT_GRANTED";
  if (scopes.includes(GMAIL_METADATA_SCOPE)) return "DEEP_CHECK_SCOPE_CONFLICT";
  return null;
}
