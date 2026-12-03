/**
 * Card JSON for the Gmail side panel. Builders only, no business logic.
 * Every risk level is written in words, never shown by color alone.
 */
export type RiskWord = "Low" | "Medium" | "High" | "Inconclusive";

export type PanelReport = {
  risk: RiskWord;
  score: number;
  verdict: string;
  overview: string;
  findings: string[];
  scope: "Headers only" | "Deep check" | "Full message";
};

export type Notice = { text: string; error?: boolean };

export type PanelView = {
  endpoint: string;
  reportUrl: string | null;
  report: PanelReport | null;
  /** From authorizedScopes only (rule 10). Null hides the toggle. */
  deepCheck: boolean | null;
  autoRevoke: boolean;
  notice?: Notice;
  probeEnabled?: boolean;
};

type Widget = Record<string, unknown>;
type Card = {
  header: { title: string; subtitle?: string };
  sections: { header?: string; widgets: Widget[] }[];
};

const GOOGLE_CONNECTIONS_URL = "https://myaccount.google.com/connections";

function text(value: string): Widget {
  return { textParagraph: { text: escapeText(value) } };
}
function labeled(label: string, value: string): Widget {
  return {
    decoratedText: {
      topLabel: escapeText(label),
      text: escapeText(value),
      wrapText: true,
    },
  };
}
/** Card text accepts a small HTML subset; escape everything from data. */
export function escapeText(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
function actionButton(
  label: string,
  endpoint: string,
  action: string,
  extra: Record<string, string> = {},
): Widget {
  return {
    text: label,
    onClick: {
      action: {
        function: endpoint,
        parameters: Object.entries({ action, ...extra }).map(
          ([key, value]) => ({
            key,
            value,
          }),
        ),
      },
    },
  };
}
function linkButton(label: string, url: string): Widget {
  return { text: label, onClick: { openLink: { url } } };
}
function buttons(...items: Widget[]): Widget {
  return { buttonList: { buttons: items } };
}

function card(
  title: string,
  sections: Card["sections"],
  subtitle?: string,
): Card {
  return { header: { title, ...(subtitle ? { subtitle } : {}) }, sections };
}

export function noticeSection(notice: Notice | undefined) {
  if (!notice) return [];
  return [
    {
      header: notice.error ? "Problem" : "Done",
      widgets: [text(notice.error ? `Problem: ${notice.text}` : notice.text)],
    },
  ];
}

function reportSection(view: PanelView): Card["sections"][number] {
  const report = view.report;
  if (!report)
    return {
      header: "MailShield check",
      widgets: [
        labeled("Risk", "Not checked yet"),
        text(
          "MailShield has no report for this email yet. A header check reads only the sender, reply-to, subject and authentication results.",
        ),
        buttons(
          actionButton("Analyze headers", view.endpoint, "analyzeHeaders"),
        ),
      ],
    };
  const widgets: Widget[] = [
    labeled("Risk", `${report.risk} risk · ${report.score} / 100`),
    labeled("Verdict", report.verdict),
    labeled("Analyzed", report.scope),
  ];
  if (report.risk === "Inconclusive")
    widgets.push(
      text(
        "The score is low, but a warning sign was found in the headers and the body was not read. Do not treat this email as safe yet.",
      ),
    );
  if (report.overview) widgets.push(text(report.overview));
  for (const finding of report.findings.slice(0, 3))
    widgets.push(text(`• ${finding}`));
  if (view.reportUrl)
    widgets.push(buttons(linkButton("Open full report", view.reportUrl)));
  return { header: "MailShield check", widgets };
}

function deepCheckSection(view: PanelView): Card["sections"] {
  if (view.deepCheck === null) return [];
  const autoRevokeLabel = view.autoRevoke
    ? "Turn off after each check: On"
    : "Turn off after each check: Off";
  const toggleAutoRevoke = actionButton(
    view.autoRevoke
      ? "Keep deep check on after checks"
      : "Turn off after each check",
    view.endpoint,
    "setAutoRevoke",
    { value: view.autoRevoke ? "false" : "true" },
  );
  if (!view.deepCheck)
    return [
      {
        header: "Deep check",
        widgets: [
          text(
            "Deep check is off. MailShield can only see this email's headers.",
          ),
          text(
            "Turning it on asks Google for read access to the email you have open. Google limits that access to the open email and its thread; MailShield reads only the open email.",
          ),
          buttons(
            actionButton("Turn on deep check", view.endpoint, "deepCheckOn"),
          ),
          labeled("Setting", autoRevokeLabel),
          buttons(toggleAutoRevoke),
        ],
      },
    ];
  return [
    {
      header: "Deep check",
      widgets: [
        text("Deep check is on for emails you open in this panel."),
        buttons(
          actionButton("Check this email", view.endpoint, "checkEmail"),
          actionButton("Turn off deep check", view.endpoint, "deepCheckOff"),
        ),
        labeled("Setting", autoRevokeLabel),
        buttons(toggleAutoRevoke),
      ],
    },
  ];
}

function probeSection(view: PanelView): Card["sections"] {
  if (!view.probeEnabled) return [];
  return [
    {
      header: "Phase 0 probe (testing only)",
      widgets: [
        text(
          "Enter the ID of a different message. MailShield tries to read it with this email's token and shows only Google's HTTP status. Expected: refused.",
        ),
        { textInput: { name: "probeMessageId", label: "Other message ID" } },
        buttons(actionButton("Run probe", view.endpoint, "probe")),
      ],
    },
  ];
}

export function panelCard(view: PanelView): Card {
  return card("MailShield", [
    ...noticeSection(view.notice),
    reportSection(view),
    ...deepCheckSection(view),
    ...probeSection(view),
  ]);
}

/**
 * After a successful revoke: no toggle, because Google now holds no grant.
 * The button reopens the panel, which asks Google for header access again
 * on this same email.
 */
export function revokedCard(view: PanelView): Card {
  return card("MailShield", [
    ...noticeSection(view.notice),
    reportSection({ ...view, deepCheck: null }),
    {
      widgets: [
        buttons(
          actionButton("Allow header access again", view.endpoint, "open"),
        ),
      ],
    },
  ]);
}

/**
 * Google's own names for each permission, as its consent screen lists them
 * (translated into the user's language there), so the user can match boxes.
 */
const GOOGLE_NAMES: Record<string, string> = {
  "https://www.googleapis.com/auth/gmail.addons.execute":
    "Run as a Gmail add-on",
  "https://www.googleapis.com/auth/gmail.addons.current.message.metadata":
    "View your email message metadata when the add-on is running",
  "https://www.googleapis.com/auth/gmail.addons.current.message.readonly":
    "View your email messages when the add-on is running",
  "https://www.googleapis.com/auth/userinfo.email":
    "See your primary Google Account email address",
};
const READ_NAME =
  GOOGLE_NAMES[
    "https://www.googleapis.com/auth/gmail.addons.current.message.readonly"
  ];

function headerBoxGuide(): Widget[] {
  return [
    text("On Google's screen:"),
    text(
      `• Tick: ${GOOGLE_NAMES["https://www.googleapis.com/auth/gmail.addons.execute"]}`,
    ),
    text(
      `• Tick: ${GOOGLE_NAMES["https://www.googleapis.com/auth/gmail.addons.current.message.metadata"]}`,
    ),
    text(
      `• Tick, if listed: ${GOOGLE_NAMES["https://www.googleapis.com/auth/userinfo.email"]}`,
    ),
    text(`• Leave unticked: ${READ_NAME}. That box is deep check.`),
    text(
      "Do not press Select all: it ticks deep check too. Then press Continue.",
    ),
  ];
}

/**
 * Shown before Google's consent screen, whose wording Google controls.
 * Give permission triggers the scope request; Google repeats that action after.
 */
export function permissionCard(endpoint: string): Card {
  return card("MailShield", [
    {
      header: "Permission needed",
      widgets: [
        text("MailShield needs your permission to turn on deep check."),
        text(
          "Google will ask you to let MailShield read the email you have open. Google limits that access to the open email and its thread; MailShield reads only the open email, analyzes it once and does not store its body.",
        ),
        text(
          `On Google's screen, tick: ${READ_NAME}. Keep MailShield's other boxes ticked, then press Continue.`,
        ),
        buttons(
          actionButton("Give permission", endpoint, "grantDeepCheck"),
          actionButton("Not now", endpoint, "open"),
        ),
      ],
    },
  ]);
}

/**
 * Shown before turning deep check off. Google can only remove the add-on's
 * whole grant, so the user re-allows header access right after; this says
 * which boxes to tick. `after` marks this press (see confirmDeepCheckOff).
 */
export function turnOffCard(
  endpoint: string,
  after: string,
  notice?: Notice,
): Card {
  return card("MailShield", [
    ...noticeSection(notice),
    {
      header: "Turn off deep check",
      widgets: [
        text(
          "To turn off deep check, MailShield removes all of its access at Google, because Google cannot remove only one permission. Google then asks you to allow header access again, on this email.",
        ),
        ...headerBoxGuide(),
        buttons(
          actionButton("Turn off deep check", endpoint, "confirmDeepCheckOff", {
            after,
          }),
          actionButton("Cancel", endpoint, "open"),
        ),
      ],
    },
  ]);
}

/**
 * A basic permission is missing. Names each one, so a repeat after consent
 * shows what Google still did not grant instead of looping.
 */
export function headerAccessCard(endpoint: string, missing: string[]): Card {
  return card("MailShield", [
    {
      header: "Permission needed",
      widgets: [
        text(
          "MailShield needs your permission to show its check for this email. It reads only this email's headers.",
        ),
        text("Google has not granted:"),
        ...missing.map((scope) => text(`• ${GOOGLE_NAMES[scope] || scope}`)),
        ...headerBoxGuide(),
        buttons(actionButton("Give permission", endpoint, "grantHeaders")),
      ],
    },
  ]);
}

export function homeCard(appUrl: string): Card {
  return card("MailShield", [
    {
      widgets: [
        text("Open an email to see its MailShield check."),
        buttons(linkButton("Open MailShield", appUrl)),
      ],
    },
  ]);
}

export function connectCard(appUrl: string): Card {
  return card("MailShield", [
    {
      header: "Connect MailShield",
      widgets: [
        text(
          "This Gmail account is not connected to MailShield. Sign in on the MailShield website and connect this mailbox to see checks here.",
        ),
        buttons(linkButton("Connect MailShield", appUrl)),
      ],
    },
  ]);
}

export function reconnectCard(appUrl: string): Card {
  return card("MailShield", [
    {
      header: "Reconnect Gmail",
      widgets: [
        text(
          "MailShield's access to this mailbox expired or was revoked. Reconnect Gmail on the MailShield website.",
        ),
        buttons(linkButton("Open MailShield", appUrl)),
      ],
    },
  ]);
}

/** Same message the website shows for a legacy broad connection. */
export function legacyCard(appUrl: string): Card {
  return card("MailShield", [
    {
      header: "Reconnect required",
      widgets: [
        text(
          "Your Gmail connection uses an older, broader permission, so monitoring and sync are paused. Use Revoke and reconnect to switch to header-only access.",
        ),
        buttons(linkButton("Open MailShield", appUrl)),
      ],
    },
  ]);
}

export function messageCard(message: string, appUrl?: string): Card {
  return card("MailShield", [
    {
      widgets: [
        text(message),
        ...(appUrl ? [buttons(linkButton("Open MailShield", appUrl))] : []),
      ],
    },
  ]);
}

export function revokeFailedNotice(): Notice {
  return {
    error: true,
    text: `Google did not confirm that read access was removed, so deep check may still be on. Remove MailShield under Third-party connections in your Google Account: ${GOOGLE_CONNECTIONS_URL}`,
  };
}

export const REVOKED_NOTICE: Notice = {
  text: "Read access removed at Google. Press Allow header access again to keep using MailShield on this email.",
};

export type AddonResponse = Record<string, unknown>;

/**
 * Response envelopes. A trigger (panel open) pushes a card; a button click
 * replaces the current card. Shapes follow Google's HTTP add-on docs.
 */
export function render(cardJson: Card, isAction: boolean): AddonResponse {
  return isAction
    ? { renderActions: { action: { navigations: [{ updateCard: cardJson }] } } }
    : { action: { navigations: [{ pushCard: cardJson }] } };
}

/** Asks Google to show its consent screen; Google repeats the action after. */
export function requestScopes(scopes: string[]): AddonResponse {
  return { requesting_google_scopes: { scopes } };
}
