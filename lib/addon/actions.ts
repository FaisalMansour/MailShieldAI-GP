import type { gmail_v1 } from "googleapis";
import type { NormalizedLink, AnalysisEmail } from "../analysis/types";
import { parseGmailMessage } from "../gmail/parser";
import type { AddonEvent } from "./event";
import {
  connectCard,
  headerAccessCard,
  homeCard,
  legacyCard,
  messageCard,
  panelCard,
  permissionCard,
  reconnectCard,
  render,
  requestScopes,
  revokedCard,
  revokeFailedNotice,
  turnOffCard,
  REVOKED_NOTICE,
  type AddonResponse,
  type Notice,
  type PanelReport,
  type PanelView,
} from "./cards";
import {
  getOpenMessage,
  probeMessageStatus,
  revokeAddonGrant,
  type FetchLike,
} from "./gmail";
import { linkAddonUser, type AddonConnection } from "./link";
import {
  ADDON_BASE_SCOPES,
  ADDON_READ_SCOPE,
  deepCheckEnabled,
  missingBaseScopes,
} from "./scopes";

const OFF_CONFIRMED_NOTICE: Notice = {
  text: "Deep check is off. Google removed MailShield's read access; it can see only this email's headers.",
};

/** What a deep check passes to analyzeStoredEmail; the body lives only here. */
export type AddonDeepCheck = {
  body: string;
  links: NormalizedLink[];
  attachments: AnalysisEmail["attachments"];
  headers: Record<string, string | null>;
  consentAt: Date;
};

export type StoredAddonEmail = { id: string; report: PanelReport | null };

/** Database and analysis access, injected so the logic is testable. */
export type AddonDeps = {
  appUrl: string;
  endpoint: string;
  probeEnabled: boolean;
  fetch: FetchLike;
  now: () => Date;
  findConnectionByMailbox(email: string): Promise<AddonConnection | null>;
  findEmail(
    userId: string,
    connectionId: string,
    gmailMessageId: string,
  ): Promise<StoredAddonEmail | null>;
  /** Stores headers only, through the website's import path. Returns the email ID. */
  importHeaders(
    userId: string,
    connectionId: string,
    message: gmail_v1.Schema$Message,
  ): Promise<string>;
  /** Consent, provider and daily-limit check (analysisPolicyError), or null. */
  analysisBlocked(userId: string): Promise<string | null>;
  analyze(
    userId: string,
    emailId: string,
    deepCheck?: AddonDeepCheck,
  ): Promise<void>;
  getAutoRevoke(userId: string): Promise<boolean>;
  setAutoRevoke(userId: string, value: boolean): Promise<void>;
  /** When Turn off last removed the add-on's grant; tells presses from repeats. */
  getRevokedAt(userId: string): Promise<Date | null>;
  setRevokedAt(userId: string, value: Date): Promise<void>;
};

const errorText: Record<string, string> = {
  ANALYSIS_CONSENT_REQUIRED:
    "AI analysis consent is off. Turn it on in the MailShield workspace first. Nothing was read.",
  AI_NOT_CONFIGURED: "AI analysis is not configured. Nothing was read.",
  DAILY_ANALYSIS_LIMIT_REACHED:
    "Your daily analysis limit has been reached. Nothing was read.",
  ANALYSIS_ALREADY_RUNNING:
    "This email is already being analyzed. Try again shortly.",
  ALREADY_ANALYZED: "This email already has a report.",
  ADDON_GMAIL_PERMISSION:
    "Google did not allow MailShield to read this email. Nothing was stored.",
  ADDON_TOKEN_MISSING:
    "Gmail did not send access for this email. Reopen the email and try again.",
  EMAIL_NOT_FOUND: "MailShield could not find this email. Try again.",
};
function failure(error: unknown): Notice {
  const code = error instanceof Error ? error.message : "";
  return {
    error: true,
    text:
      errorText[code] ||
      "The check did not finish. Nothing from the email body was stored. You can try again.",
  };
}

function reportUrl(appUrl: string, email: StoredAddonEmail | null) {
  return email ? `${appUrl}/emails/${encodeURIComponent(email.id)}` : null;
}

/**
 * Handles one verified add-on request. The caller has already verified
 * Google's signature (rule 8) and the user's ID token.
 */
export async function handleAddonEvent(
  event: AddonEvent,
  verifiedEmail: string | null,
  deps: AddonDeps,
): Promise<AddonResponse> {
  const show = (cardJson: Parameters<typeof render>[0]) =>
    render(cardJson, event.isAction);

  // A missing basic permission is shown as a card that names it, never
  // requested in a silent loop: if Google still does not report it after
  // consent, the user sees which one instead of the same screen again.
  const missing = missingBaseScopes(event.authorizedScopes);
  if (missing.length) {
    if (event.action === "grantHeaders") return requestScopes(missing);
    return show(headerAccessCard(deps.endpoint, missing));
  }

  const link = await linkAddonUser(verifiedEmail, deps.findConnectionByMailbox);
  if (link.kind === "NOT_LINKED") return show(connectCard(deps.appUrl));
  if (link.kind === "LEGACY") return show(legacyCard(deps.appUrl));
  if (link.kind === "RECONNECT") return show(reconnectCard(deps.appUrl));
  const { userId, connectionId } = link;

  const messageId = event.messageId;
  if (!messageId) return show(homeCard(deps.appUrl));
  const tokens = {
    userOAuthToken: event.userOAuthToken,
    messageToken: event.messageToken,
  };
  const deepCheck = deepCheckEnabled(event.authorizedScopes);

  const revokeStamp = async () =>
    (await deps.getRevokedAt(userId))?.toISOString() ?? "none";

  const panel = async (notice?: Notice): Promise<PanelView> => {
    const [email, autoRevoke] = await Promise.all([
      deps.findEmail(userId, connectionId, messageId),
      deps.getAutoRevoke(userId),
    ]);
    return {
      endpoint: deps.endpoint,
      reportUrl: reportUrl(deps.appUrl, email),
      report: email?.report || null,
      deepCheck,
      autoRevoke,
      notice,
      probeEnabled: deps.probeEnabled,
    };
  };

  switch (event.action) {
    case "deepCheckOn":
      // Explain first in MailShield's own words; Google's screen is generic.
      if (!deepCheck) return show(permissionCard(deps.endpoint));
      return show(
        panelCard(
          await panel({
            text: "Deep check is on. Google allowed read access to the email you have open.",
          }),
        ),
      );

    case "grantDeepCheck":
      // Google repeats this action after its consent screen.
      if (!deepCheck) return requestScopes([ADDON_READ_SCOPE]);
      return show(
        panelCard(
          await panel({
            text: "Deep check is on. Google allowed read access to the email you have open.",
          }),
        ),
      );

    case "deepCheckOff":
      // First say which boxes to tick on Google's screen, then remove access.
      if (!deepCheck) return show(panelCard(await panel(OFF_CONFIRMED_NOTICE)));
      return show(turnOffCard(deps.endpoint, await revokeStamp()));

    case "confirmDeepCheckOff": {
      if (!deepCheck) return show(panelCard(await panel(OFF_CONFIRMED_NOTICE)));
      // Google repeats this action, with the same parameters, after the
      // consent screen requested below. A repeat carries the stamp from
      // before that revoke, so it no longer matches: the read box was ticked
      // again. Say so instead of revoking in a loop.
      if (event.parameters.after !== (await revokeStamp()))
        return show(
          turnOffCard(deps.endpoint, await revokeStamp(), {
            error: true,
            text: "Deep check is still on: on Google's screen, the box to view your email messages was ticked again. Try again and leave that box unticked.",
          }),
        );
      const revoked = await revokeAddonGrant(event.userOAuthToken, deps.fetch);
      if (!revoked) return show(panelCard(await panel(revokeFailedNotice())));
      await deps.setRevokedAt(userId, deps.now());
      // The revoke removed the add-on's whole grant, headers included. Ask
      // Google for header access again right away, on this same email.
      return requestScopes(ADDON_BASE_SCOPES);
    }

    case "setAutoRevoke": {
      const value = event.parameters.value === "true";
      await deps.setAutoRevoke(userId, value);
      return show(
        panelCard(
          await panel({
            text: value
              ? "Deep check will turn off after each check."
              : "Deep check will stay on until you turn it off.",
          }),
        ),
      );
    }

    case "analyzeHeaders": {
      let notice: Notice = { text: "Header check complete." };
      try {
        const blocked = await deps.analysisBlocked(userId);
        if (blocked) throw new Error(blocked);
        const existing = await deps.findEmail(userId, connectionId, messageId);
        if (existing?.report) throw new Error("ALREADY_ANALYZED");
        // Rule 3: headers only. metadata format never returns the body.
        const emailId =
          existing?.id ??
          (await deps.importHeaders(
            userId,
            connectionId,
            await getOpenMessage(tokens, messageId, "metadata", deps.fetch),
          ));
        await deps.analyze(userId, emailId);
      } catch (error) {
        notice = failure(error);
      }
      return show(panelCard(await panel(notice)));
    }

    case "checkEmail": {
      if (!deepCheck) return show(permissionCard(deps.endpoint));
      let notice: Notice = {
        text: "Deep check complete. The email was read once, analyzed and discarded. Its body was not stored.",
      };
      let analyzed = false;
      try {
        const blocked = await deps.analysisBlocked(userId);
        if (blocked) throw new Error(blocked);
        // Rule 4: exactly one messages.get, for the open message.
        const message = await getOpenMessage(
          tokens,
          messageId,
          "full",
          deps.fetch,
        );
        const existing = await deps.findEmail(userId, connectionId, messageId);
        // importHeaders parses headers only, even from a full message.
        const emailId =
          existing?.id ??
          (await deps.importHeaders(userId, connectionId, message));
        const parsed = parseGmailMessage(message);
        await deps.analyze(userId, emailId, {
          body: parsed.plainTextBody,
          links: parsed.extractedLinks,
          attachments: parsed.attachments,
          headers: parsed.selectedHeaders,
          consentAt: deps.now(),
        });
        analyzed = true;
      } catch (error) {
        notice = failure(error);
      }
      if (analyzed && (await deps.getAutoRevoke(userId))) {
        const revoked = await revokeAddonGrant(
          event.userOAuthToken,
          deps.fetch,
        );
        if (!revoked) {
          const failed = revokeFailedNotice();
          return show(
            panelCard(
              await panel({
                error: true,
                text: `${notice.text} ${failed.text}`,
              }),
            ),
          );
        }
        return show(
          revokedCard(
            await panel({ text: `${notice.text} ${REVOKED_NOTICE.text}` }),
          ),
        );
      }
      return show(panelCard(await panel(notice)));
    }

    case "probe": {
      if (!deps.probeEnabled)
        return show(messageCard("This action is not available.", deps.appUrl));
      const other = event.formInputs.probeMessageId || "";
      if (!/^[0-9a-f]{6,24}$/i.test(other) || other.toLowerCase() === messageId)
        return show(
          panelCard(
            await panel({
              error: true,
              text: "Enter the hex ID of a different message.",
            }),
          ),
        );
      let status: number | string;
      try {
        status = await probeMessageStatus(
          tokens,
          other.toLowerCase(),
          deps.fetch,
        );
      } catch {
        status = "request failed";
      }
      return show(
        panelCard(
          await panel({
            text: `Probe result: Google answered HTTP ${status} for the other message (expected 401, 403 or 404).`,
          }),
        ),
      );
    }

    case "open":
    default:
      return show(panelCard(await panel()));
  }
}
