/**
 * Card JSON for the Gmail side panel. Builders only, no business logic.
 * Styled like the website: its colors, lucide icons (public/addon/icons,
 * from scripts/addon-icons.ts) and filled indigo buttons. Every risk level
 * and state is written in words, never shown by color or icon alone.
 */
export type RiskWord = "Low" | "Medium" | "High" | "Inconclusive";

export type PanelReport = {
  risk: RiskWord;
  score: number;
  verdict: string;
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
type Section = {
  header?: string;
  widgets: Widget[];
  collapsible?: boolean;
  uncollapsibleWidgetsCount?: number;
};
type Card = {
  header: {
    title: string;
    subtitle?: string;
    imageUrl?: string;
    imageType?: "SQUARE" | "CIRCLE";
    imageAltText?: string;
  };
  sections: Section[];
};

const GOOGLE_CONNECTIONS_URL = "https://myaccount.google.com/connections";

/** Website tokens (app/globals.css). */
const COLOR = {
  primary: "#4f46e5",
  violet: "#7c3aed",
  success: "#059669",
  warning: "#d97706",
  danger: "#dc2626",
  muted: "#64748b",
};
const RISK_COLOR: Record<RiskWord, string> = {
  Low: COLOR.success,
  Medium: COLOR.warning,
  High: COLOR.danger,
  Inconclusive: COLOR.warning,
};

type IconName =
  | "risk-low"
  | "risk-medium"
  | "risk-high"
  | "risk-inconclusive"
  | "risk-none"
  | "verdict"
  | "scope"
  | "finding"
  | "deep-off"
  | "deep-on"
  | "auto"
  | "info"
  | "done"
  | "problem"
  | "permission"
  | "tick"
  | "untick"
  | "warning"
  | "report"
  | "link";

/** Card text accepts a small HTML subset; escape everything from data. */
export function escapeText(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Gmail lays the panel out right to left in RTL languages, which moves an
 * English sentence's trailing period and leading bullet to the wrong side.
 * Left-to-right marks keep them in place.
 */
function ltr(html: string) {
  return `‎${html}‎`;
}
function bold(value: string) {
  return `<b>${escapeText(value)}</b>`;
}
function colored(value: string, color: string, strong = false) {
  const inner = strong ? bold(value) : escapeText(value);
  return `<font color="${color}">${inner}</font>`;
}

/** Assets are served by the same deployment as the endpoint. */
class Ui {
  readonly origin: string;
  constructor(url: string) {
    this.origin = new URL(url).origin;
  }
  iconUrl(name: IconName) {
    return `${this.origin}/addon/icons/${name}.png`;
  }
  header(subtitle: string): Card["header"] {
    return {
      title: "MailShield AI",
      subtitle,
      imageUrl: `${this.origin}/addon-logo.png`,
      imageType: "SQUARE",
      imageAltText: "MailShield",
    };
  }
  item(
    icon: IconName,
    html: string,
    options: {
      top?: string;
      bottom?: string;
      button?: Widget;
      switchControl?: Widget;
    } = {},
  ): Widget {
    return {
      decoratedText: {
        startIcon: { iconUrl: this.iconUrl(icon), altText: "" },
        ...(options.top ? { topLabel: ltr(escapeText(options.top)) } : {}),
        text: ltr(html),
        ...(options.bottom
          ? { bottomLabel: ltr(escapeText(options.bottom)) }
          : {}),
        wrapText: true,
        ...(options.button ? { button: options.button } : {}),
        ...(options.switchControl
          ? { switchControl: options.switchControl }
          : {}),
      },
    };
  }
}

function paragraph(html: string): Widget {
  return { textParagraph: { text: ltr(html) } };
}
function muted(value: string): Widget {
  return paragraph(colored(value, COLOR.muted));
}
const divider: Widget = { divider: {} };

function rgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return {
    red: ((n >> 16) & 255) / 255,
    green: ((n >> 8) & 255) / 255,
    blue: (n & 255) / 255,
    alpha: 1,
  };
}
function onClickAction(
  endpoint: string,
  action: string,
  extra: Record<string, string> = {},
) {
  return {
    action: {
      function: endpoint,
      parameters: Object.entries({ action, ...extra }).map(([key, value]) => ({
        key,
        value,
      })),
    },
  };
}
/** A filled button in the website's indigo, or danger red. */
function primaryButton(
  label: string,
  onClick: Widget,
  color: string = COLOR.primary,
): Widget {
  return { text: label, color: rgb(color), onClick };
}
/** A plain text button, for secondary choices. */
function plainButton(label: string, onClick: Widget): Widget {
  return { text: label, onClick };
}
function actionClick(
  endpoint: string,
  action: string,
  extra?: Record<string, string>,
): Widget {
  return onClickAction(endpoint, action, extra);
}
function linkClick(url: string): Widget {
  return { openLink: { url } };
}
function buttons(...items: Widget[]): Widget {
  return { buttonList: { buttons: items } };
}

function noticeSection(ui: Ui, notice: Notice | undefined): Section[] {
  if (!notice) return [];
  return [
    {
      widgets: [
        ui.item(
          notice.error ? "problem" : "done",
          notice.error
            ? colored(notice.text, COLOR.danger)
            : escapeText(notice.text),
          { top: notice.error ? "Problem" : "Done" },
        ),
      ],
    },
  ];
}

const RISK_ICON: Record<RiskWord, IconName> = {
  Low: "risk-low",
  Medium: "risk-medium",
  High: "risk-high",
  Inconclusive: "risk-inconclusive",
};

const THREAT_WORDS = new Set([
  "phishing",
  "scam",
  "impersonation",
  "malware",
  "spam",
]);

/** One plain headline and one line of advice; details stay in the report. */
function plainSummary(report: PanelReport) {
  const kind = report.verdict.toLowerCase();
  const looksLike = THREAT_WORDS.has(kind) ? `Looks like ${kind}. ` : "";
  switch (report.risk) {
    case "High":
      return {
        headline: "Likely dangerous",
        advice: `${looksLike}Don't click links, open attachments or reply.`,
      };
    case "Medium":
      return {
        headline: "Be careful",
        advice: `${looksLike}Some things look suspicious. Check the sender before you act.`,
      };
    case "Inconclusive":
      return {
        headline: "Not sure yet",
        advice:
          "A warning sign was found, but the message itself was not read. Run a deep check before you trust it.",
      };
    default:
      return {
        headline: "Looks safe",
        advice:
          report.scope === "Headers only"
            ? "No warning signs in the sender details. Still take care with unexpected links."
            : "No warning signs found.",
      };
  }
}

/** First sentence of a finding, kept short for the side panel. */
function shortFinding(finding: string) {
  const first = finding.trim().split(/(?<=[.!?])\s/)[0] || "";
  return first.length > 110 ? `${first.slice(0, 107).trimEnd()}…` : first;
}

function reportSection(ui: Ui, view: PanelView): Section {
  const report = view.report;
  if (!report)
    return {
      header: "Email check",
      widgets: [
        ui.item("risk-none", bold("Not checked yet"), { top: "Risk" }),
        muted(
          "MailShield has no report for this email yet. A header check reads only the sender, reply-to, subject and authentication results.",
        ),
        buttons(
          primaryButton(
            "Analyze headers",
            actionClick(view.endpoint, "analyzeHeaders"),
          ),
        ),
      ],
    };
  const summary = plainSummary(report);
  const widgets: Widget[] = [
    ui.item(
      RISK_ICON[report.risk],
      colored(summary.headline, RISK_COLOR[report.risk], true),
      {
        bottom: `${report.risk} risk · ${report.score} / 100 · ${report.scope}`,
      },
    ),
    paragraph(escapeText(summary.advice)),
  ];
  const findings = report.findings
    .map(shortFinding)
    .filter(Boolean)
    .slice(0, 3);
  if (findings.length) {
    widgets.push(divider, paragraph(bold("What we noticed")));
    for (const finding of findings)
      widgets.push(ui.item("finding", escapeText(finding)));
  }
  if (view.reportUrl)
    widgets.push(
      buttons(primaryButton("See full report", linkClick(view.reportUrl))),
    );
  return { header: "Email check", widgets };
}

function deepCheckSection(ui: Ui, view: PanelView): Section[] {
  if (view.deepCheck === null) return [];
  const on = view.deepCheck;
  const widgets: Widget[] = [
    ui.item(
      on ? "deep-on" : "deep-off",
      on
        ? colored("Deep check is on", COLOR.violet, true)
        : bold("Deep check is off"),
      {
        top: "Deep check",
        bottom: on
          ? "Can read the email you have open"
          : "Turn on deep check to read this email once",
        switchControl: {
          name: "deepCheck",
          selected: on,
          controlType: "SWITCH",
          onChangeAction: onClickAction(
            view.endpoint,
            on ? "deepCheckOff" : "deepCheckOn",
          ).action,
        },
      },
    ),
    muted(
      on
        ? "Google allowed read access to the email you have open. MailShield reads it once, analyzes it and does not store its body."
        : "MailShield can only see this email's headers. Turning deep check on asks Google for read access to the email you have open, and only that email.",
    ),
  ];
  if (on)
    widgets.push(
      buttons(
        primaryButton(
          "Check this email",
          actionClick(view.endpoint, "checkEmail"),
          COLOR.violet,
        ),
        plainButton(
          "Turn off deep check",
          actionClick(view.endpoint, "deepCheckOff"),
        ),
      ),
    );
  widgets.push(
    divider,
    ui.item("auto", bold("Turn off after each check"), {
      bottom: view.autoRevoke
        ? "On: deep check switches off after every check"
        : "Off: deep check stays on until you turn it off",
      switchControl: {
        name: "autoRevoke",
        selected: view.autoRevoke,
        controlType: "SWITCH",
        onChangeAction: onClickAction(view.endpoint, "setAutoRevoke", {
          value: view.autoRevoke ? "false" : "true",
        }).action,
      },
    }),
  );
  return [{ header: "Deep check", widgets }];
}

function probeSection(ui: Ui, view: PanelView): Section[] {
  if (!view.probeEnabled) return [];
  return [
    {
      header: "Phase 0 probe (testing only)",
      collapsible: true,
      uncollapsibleWidgetsCount: 1,
      widgets: [
        muted(
          "Enter the ID of a different message. MailShield tries to read it with this email's token and shows only Google's HTTP status. Expected: refused.",
        ),
        { textInput: { name: "probeMessageId", label: "Other message ID" } },
        buttons(plainButton("Run probe", actionClick(view.endpoint, "probe"))),
      ],
    },
  ];
}

function card(ui: Ui, subtitle: string, sections: Section[]): Card {
  return { header: ui.header(subtitle), sections };
}

export function panelCard(view: PanelView): Card {
  const ui = new Ui(view.endpoint);
  return card(ui, "Email security check", [
    ...noticeSection(ui, view.notice),
    reportSection(ui, view),
    ...deepCheckSection(ui, view),
    ...probeSection(ui, view),
  ]);
}

/**
 * After a successful revoke: no toggle, because Google now holds no grant.
 * The button reopens the panel, which asks Google for header access again
 * on this same email.
 */
export function revokedCard(view: PanelView): Card {
  const ui = new Ui(view.endpoint);
  return card(ui, "Email security check", [
    ...noticeSection(ui, view.notice),
    reportSection(ui, { ...view, deepCheck: null }),
    {
      widgets: [
        buttons(
          primaryButton(
            "Allow header access again",
            actionClick(view.endpoint, "open"),
          ),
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
const name = (scope: string) => GOOGLE_NAMES[scope] || scope;
const EXECUTE = "https://www.googleapis.com/auth/gmail.addons.execute";
const METADATA =
  "https://www.googleapis.com/auth/gmail.addons.current.message.metadata";
const READ =
  "https://www.googleapis.com/auth/gmail.addons.current.message.readonly";
const EMAIL = "https://www.googleapis.com/auth/userinfo.email";

/** Which boxes to tick on Google's screen when re-allowing header access. */
function headerBoxGuide(ui: Ui): Section {
  return {
    header: "On Google's screen",
    widgets: [
      ui.item("tick", escapeText(name(EXECUTE)), {
        top: "Tick",
      }),
      ui.item("tick", escapeText(name(METADATA)), {
        top: "Tick",
      }),
      ui.item("tick", escapeText(name(EMAIL)), {
        top: "Tick, if listed",
      }),
      ui.item("untick", escapeText(name(READ)), {
        top: "Leave unticked",
        bottom: "That box is deep check",
      }),
      ui.item(
        "warning",
        colored("Do not press Select all", COLOR.danger, true),
        { bottom: "It ticks deep check too. Then press Continue." },
      ),
    ],
  };
}

/**
 * Shown before Google's consent screen, whose wording Google controls.
 * Give permission triggers the scope request; Google repeats that action after.
 */
export function permissionCard(endpoint: string): Card {
  const ui = new Ui(endpoint);
  return card(ui, "Turn on deep check", [
    {
      widgets: [
        ui.item(
          "permission",
          bold("MailShield needs your permission to turn on deep check."),
          { top: "Permission needed" },
        ),
        muted(
          "Google will ask you to let MailShield read the email you have open. Google limits that access to the open email and its thread; MailShield reads only the open email, analyzes it once and does not store its body.",
        ),
      ],
    },
    {
      header: "On Google's screen",
      widgets: [
        ui.item("tick", escapeText(name(READ)), {
          top: "Tick",
          bottom: "Keep MailShield's other boxes ticked, then press Continue",
        }),
        buttons(
          primaryButton(
            "Give permission",
            actionClick(endpoint, "grantDeepCheck"),
          ),
          plainButton("Not now", actionClick(endpoint, "open")),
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
  const ui = new Ui(endpoint);
  const guide = headerBoxGuide(ui);
  return card(ui, "Turn off deep check", [
    ...noticeSection(ui, notice),
    {
      widgets: [
        ui.item("deep-off", bold("Turn off deep check"), {
          top: "Deep check",
        }),
        muted(
          "To turn off deep check, MailShield removes all of its access at Google, because Google cannot remove only one permission. Google then asks you to allow header access again, on this email.",
        ),
      ],
    },
    {
      ...guide,
      widgets: [
        ...guide.widgets,
        buttons(
          primaryButton(
            "Turn off deep check",
            actionClick(endpoint, "confirmDeepCheckOff", { after }),
          ),
          plainButton("Cancel", actionClick(endpoint, "open")),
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
  const ui = new Ui(endpoint);
  const guide = headerBoxGuide(ui);
  return card(ui, "Permission needed", [
    {
      widgets: [
        ui.item(
          "permission",
          bold(
            "MailShield needs your permission to show its check for this email.",
          ),
          {
            top: "Permission needed",
            bottom: "It reads only this email's headers",
          },
        ),
      ],
    },
    {
      header: "Google has not granted",
      widgets: missing.map((scope) =>
        ui.item("untick", escapeText(name(scope))),
      ),
    },
    {
      ...guide,
      widgets: [
        ...guide.widgets,
        buttons(
          primaryButton(
            "Give permission",
            actionClick(endpoint, "grantHeaders"),
          ),
        ),
      ],
    },
  ]);
}

function simpleCard(
  appUrl: string,
  subtitle: string,
  icon: IconName,
  title: string,
  body: string,
  button?: Widget,
): Card {
  const ui = new Ui(appUrl);
  return card(ui, subtitle, [
    {
      widgets: [
        ui.item(icon, bold(title)),
        muted(body),
        ...(button ? [buttons(button)] : []),
      ],
    },
  ]);
}

export function homeCard(appUrl: string): Card {
  return simpleCard(
    appUrl,
    "Email security check",
    "scope",
    "Open an email",
    "Open an email to see its MailShield check.",
    primaryButton("Open MailShield", linkClick(appUrl)),
  );
}

export function connectCard(appUrl: string): Card {
  return simpleCard(
    appUrl,
    "Connect MailShield",
    "link",
    "Connect MailShield",
    "This Gmail account is not connected to MailShield. Sign in on the MailShield website and connect this mailbox to see checks here.",
    primaryButton("Connect MailShield", linkClick(appUrl)),
  );
}

export function reconnectCard(appUrl: string): Card {
  return simpleCard(
    appUrl,
    "Reconnect Gmail",
    "problem",
    "Reconnect Gmail",
    "MailShield's access to this mailbox expired or was revoked. Reconnect Gmail on the MailShield website.",
    primaryButton("Open MailShield", linkClick(appUrl)),
  );
}

/** Same message the website shows for a legacy broad connection. */
export function legacyCard(appUrl: string): Card {
  return simpleCard(
    appUrl,
    "Reconnect required",
    "warning",
    "Reconnect required",
    "Your Gmail connection uses an older, broader permission, so monitoring and sync are paused. Use Revoke and reconnect to switch to header-only access.",
    primaryButton("Open MailShield", linkClick(appUrl)),
  );
}

export function messageCard(message: string, appUrl: string): Card {
  return simpleCard(
    appUrl,
    "Email security check",
    "info",
    "MailShield",
    message,
    primaryButton("Open MailShield", linkClick(appUrl)),
  );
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
