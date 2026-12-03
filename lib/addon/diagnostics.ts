import type { AddonEvent } from "./event";

/**
 * Phase 0 only (ADDON_PHASE0_PROBE=1): one line per request describing the
 * flow, so permission loops can be traced in the Vercel logs. It holds
 * action names, scope names, key names and the response kind. Never a token,
 * message ID, value or any email content (rule 6).
 */
export function describeAddonRequest(
  raw: unknown,
  event: AddonEvent,
  response: Record<string, unknown>,
) {
  const keys = (value: unknown) =>
    value && typeof value === "object" ? Object.keys(value).sort() : [];
  const body = (raw || {}) as Record<string, unknown>;
  const scopes = event.authorizedScopes.map((scope) =>
    scope.replace("https://www.googleapis.com/auth/", ""),
  );
  const requested = (
    response.requesting_google_scopes as { scopes?: string[] } | undefined
  )?.scopes;
  const cardJson = JSON.stringify(response);
  const kind = requested
    ? `requestScopes(${requested.map((s) => s.replace("https://www.googleapis.com/auth/", "")).join(",")})`
    : `${"renderActions" in response ? "updateCard" : "pushCard"}${
        cardJson.includes("Google has not granted")
          ? ":missingBase"
          : cardJson.includes("Permission needed")
            ? ":permission"
            : ""
      }${cardJson.includes("Deep check is on") ? ":on" : ""}${
        cardJson.includes("Deep check is off") ? ":off" : ""
      }`;
  return JSON.stringify({
    addonTrace: true,
    action: event.parameters.action ?? null,
    isAction: event.isAction,
    hasMessage: Boolean(event.messageId),
    scopes,
    bodyKeys: keys(body),
    authKeys: keys(body.authorizationEventObject),
    commonKeys: keys(body.commonEventObject),
    response: kind,
  });
}

/** The only log call in the add-on; the privacy test allows it here alone. */
export function traceAddonRequest(
  raw: unknown,
  event: AddonEvent,
  response: Record<string, unknown>,
) {
  console.info(describeAddonRequest(raw, event, response));
}
