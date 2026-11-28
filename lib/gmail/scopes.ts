export const GMAIL_METADATA_SCOPE =
  "https://www.googleapis.com/auth/gmail.metadata";
export const GMAIL_READONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_MODIFY_SCOPE =
  "https://www.googleapis.com/auth/gmail.modify";

/** Scopes that let MailShield list messages, read headers, and watch the inbox. */
export const MONITORING_SCOPES = [
  GMAIL_METADATA_SCOPE,
  GMAIL_READONLY_SCOPE,
  GMAIL_MODIFY_SCOPE,
];

export function scopeList(value: string | null | undefined) {
  return (value || "").split(/\s+/).filter(Boolean);
}

export function hasMonitoringScope(value: string | null | undefined) {
  return scopeList(value).some((scope) => MONITORING_SCOPES.includes(scope));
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
