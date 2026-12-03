import { z } from "zod";

/**
 * The parts of a Google Workspace add-on event that MailShield uses.
 * Field names follow Google's HTTP add-on docs (alternate runtimes):
 * authorizationEventObject.{userOAuthToken,userIdToken,authorizedScopes},
 * gmail.{messageId,threadId,accessToken}, commonEventObject.{parameters,formInputs}.
 */
const eventSchema = z.object({
  commonEventObject: z
    .object({
      hostApp: z.string().optional(),
      parameters: z.record(z.string(), z.string()).optional(),
      formInputs: z
        .record(
          z.string(),
          z.object({
            stringInputs: z
              .object({ value: z.array(z.string()).optional() })
              .optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  authorizationEventObject: z
    .object({
      userOAuthToken: z.string().optional(),
      userIdToken: z.string().optional(),
      authorizedScopes: z.array(z.string()).optional(),
    })
    .optional(),
  gmail: z
    .object({
      messageId: z.string().optional(),
      threadId: z.string().optional(),
      accessToken: z.string().optional(),
    })
    .optional(),
});

export const ADDON_ACTIONS = [
  "open",
  "grantHeaders",
  "analyzeHeaders",
  "deepCheckOn",
  "grantDeepCheck",
  "deepCheckOff",
  "confirmDeepCheckOff",
  "checkEmail",
  "setAutoRevoke",
  "probe",
] as const;
export type AddonAction = (typeof ADDON_ACTIONS)[number];

export type AddonEvent = {
  action: AddonAction;
  /** True for a button click; false for the panel trigger or homepage. */
  isAction: boolean;
  parameters: Record<string, string>;
  formInputs: Record<string, string>;
  authorizedScopes: string[];
  userOAuthToken: string | null;
  userIdToken: string | null;
  /** Gmail API message ID (hex) of the open message, or null on the homepage. */
  messageId: string | null;
  /** Per-message token for the X-Goog-Gmail-Access-Token header. */
  messageToken: string | null;
};

/**
 * The Gmail API uses hex message IDs. Google's HTTP add-on sample shows
 * `msg-f:<decimal>`; that decimal is the same number as the hex API ID.
 * Anything else is refused, so a crafted ID never reaches a Gmail URL.
 */
export function toApiMessageId(raw: string | null | undefined) {
  if (!raw) return null;
  if (/^[0-9a-f]{6,24}$/i.test(raw)) return raw.toLowerCase();
  const legacy = /^msg-f:(\d{1,30})$/.exec(raw);
  if (legacy) {
    const hex = BigInt(legacy[1]).toString(16);
    return hex.length <= 24 ? hex : null;
  }
  return null;
}

export function parseAddonEvent(body: unknown): AddonEvent {
  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) throw new Error("ADDON_BAD_EVENT");
  const event = parsed.data;
  const parameters = event.commonEventObject?.parameters || {};
  const requested = parameters.action;
  const action = ADDON_ACTIONS.find((item) => item === requested) || "open";
  const formInputs: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    event.commonEventObject?.formInputs || {},
  )) {
    const first = value.stringInputs?.value?.[0];
    if (typeof first === "string") formInputs[key] = first;
  }
  const auth = event.authorizationEventObject;
  return {
    action,
    isAction: Boolean(requested),
    parameters,
    formInputs,
    authorizedScopes: auth?.authorizedScopes || [],
    userOAuthToken: auth?.userOAuthToken || null,
    userIdToken: auth?.userIdToken || null,
    messageId: toApiMessageId(event.gmail?.messageId),
    messageToken: event.gmail?.accessToken || null,
  };
}
