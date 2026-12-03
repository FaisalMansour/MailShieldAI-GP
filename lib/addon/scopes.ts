import { BROAD_GMAIL_SCOPES, GMAIL_METADATA_SCOPE } from "../gmail/scopes";

/**
 * Scopes for the MailShield Gmail add-on (Task B8, docs/ADDON_BUILD_SPEC.md).
 * The add-on lives in its own Google Cloud project, so its grant is separate
 * from the website's header-only monitoring grant.
 */
export const ADDON_EXECUTE_SCOPE =
  "https://www.googleapis.com/auth/gmail.addons.execute";
/** Headers of the open message only. Needed for the warning panel. */
export const ADDON_METADATA_SCOPE =
  "https://www.googleapis.com/auth/gmail.addons.current.message.metadata";
/**
 * Content of the open message (and, per Google, its thread). Requested only
 * when the user turns deep check on; MailShield reads the open message alone.
 */
export const ADDON_READ_SCOPE =
  "https://www.googleapis.com/auth/gmail.addons.current.message.readonly";
/** Needed for the event's userIdToken, which links the add-on to MailShield. */
export const ADDON_EMAIL_SCOPE =
  "https://www.googleapis.com/auth/userinfo.email";

/** Exactly the scopes listed in the deployment file (addon/deployment.template.json). */
export const ADDON_DEPLOYMENT_SCOPES = [
  ADDON_EXECUTE_SCOPE,
  ADDON_METADATA_SCOPE,
  ADDON_READ_SCOPE,
  ADDON_EMAIL_SCOPE,
];

/** Rule 1: everything the add-on may ever hold. */
export const ADDON_ALLOWED_SCOPES = [
  ...ADDON_DEPLOYMENT_SCOPES,
  "openid",
  "email",
];

/** Rule 1: never requested by the add-on (the website's broad list, plus more). */
export const ADDON_FORBIDDEN_SCOPES = [
  ...BROAD_GMAIL_SCOPES,
  GMAIL_METADATA_SCOPE,
  "https://www.googleapis.com/auth/gmail.labels",
];

/** What the panel needs before it can show anything. Never the read scope. */
export const ADDON_BASE_SCOPES = [
  ADDON_EXECUTE_SCOPE,
  ADDON_METADATA_SCOPE,
  ADDON_EMAIL_SCOPE,
];

/**
 * Rule 10: deep check is ON only when Google says the read scope is granted
 * for this request. Never read from a database flag.
 */
export function deepCheckEnabled(authorizedScopes: readonly string[]) {
  return authorizedScopes.includes(ADDON_READ_SCOPE);
}

/** Base scopes Google has not granted yet (the read scope is never included). */
export function missingBaseScopes(authorizedScopes: readonly string[]) {
  return ADDON_BASE_SCOPES.filter((scope) => !authorizedScopes.includes(scope));
}
