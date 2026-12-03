import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { gmail_v1 } from "googleapis";
import {
  verifyAddonRequest,
  verifyAddonUser,
  type VerifyIdToken,
} from "../lib/addon/verify-request";
import { parseAddonEvent, toApiMessageId } from "../lib/addon/event";
import { describeAddonRequest } from "../lib/addon/diagnostics";
import { linkAddonUser, type AddonConnection } from "../lib/addon/link";
import {
  handleAddonEvent,
  type AddonDeepCheck,
  type AddonDeps,
} from "../lib/addon/actions";
import {
  ADDON_ALLOWED_SCOPES,
  ADDON_BASE_SCOPES,
  ADDON_DEPLOYMENT_SCOPES,
  ADDON_FORBIDDEN_SCOPES,
  ADDON_READ_SCOPE,
} from "../lib/addon/scopes";
import { parseGmailMetadata } from "../lib/gmail/parser";
import { panelCard, type PanelReport } from "../lib/addon/cards";

const ENDPOINT = "https://mailshield.example/api/addon";
const SERVICE_ACCOUNT =
  "service-123@gcp-sa-gsuiteaddons.iam.gserviceaccount.com";
const CLIENT_ID = "addon-client.apps.googleusercontent.com";
const NOW = Date.UTC(2026, 11, 3, 12);
const OPEN_ID = "18c2f0a1b2c3d4e5";
const MAILBOX = "student@example.com";

function payload(overrides: Record<string, unknown> = {}) {
  return {
    iss: "https://accounts.google.com",
    aud: ENDPOINT,
    exp: NOW / 1000 + 600,
    iat: NOW / 1000 - 10,
    email: SERVICE_ACCOUNT,
    email_verified: true,
    sub: "1",
    ...overrides,
  };
}
/** Mock of google-auth-library: returns the payload, or throws like it would. */
function verifier(body: Record<string, unknown> | Error): VerifyIdToken {
  return async () => {
    if (body instanceof Error) throw body;
    return { getPayload: () => body as never };
  };
}

test("add-on requests need Google's signature, audience, issuer and service account", async () => {
  const expected = { audience: ENDPOINT, serviceAccount: SERVICE_ACCOUNT };
  await verifyAddonRequest("Bearer a.b.c", expected, verifier(payload()), NOW);
  const refused = [
    // Unsigned: no token, or not a bearer token.
    [null, payload()],
    ["", payload()],
    ["Basic a.b.c", payload()],
    // Bad signature or expired, as reported by the verifier.
    ["Bearer a.b.c", new Error("Invalid token signature")],
    ["Bearer a.b.c", new Error("Token used too late")],
    // Expired even if the verifier let it through.
    ["Bearer a.b.c", payload({ exp: NOW / 1000 - 1 })],
    ["Bearer a.b.c", payload({ aud: "https://other.example/api/addon" })],
    ["Bearer a.b.c", payload({ iss: "https://evil.example" })],
    ["Bearer a.b.c", payload({ email: "someone@example.com" })],
    ["Bearer a.b.c", payload({ email_verified: false })],
  ] as const;
  for (const [header, body] of refused)
    await assert.rejects(
      verifyAddonRequest(header, expected, verifier(body), NOW),
      /ADDON_UNAUTHORIZED/,
    );
  await assert.rejects(
    verifyAddonRequest(
      "Bearer a.b.c",
      { audience: "", serviceAccount: SERVICE_ACCOUNT },
      verifier(payload()),
      NOW,
    ),
  );
});

test("the user ID token gives a verified, lower-cased email or nothing", async () => {
  const user = payload({ aud: CLIENT_ID, email: "Student@Example.com" });
  assert.equal(
    await verifyAddonUser(
      "u.i.d",
      { clientId: CLIENT_ID },
      verifier(user),
      NOW,
    ),
    MAILBOX,
  );
  assert.equal(
    await verifyAddonUser(null, { clientId: CLIENT_ID }, verifier(user), NOW),
    null,
  );
  for (const body of [
    { ...user, email_verified: false },
    { ...user, aud: ENDPOINT },
    { ...user, exp: NOW / 1000 - 5 },
  ])
    await assert.rejects(
      verifyAddonUser("u.i.d", { clientId: CLIENT_ID }, verifier(body), NOW),
    );
});

test("event message IDs become Gmail API hex IDs or are refused", () => {
  assert.equal(toApiMessageId("18C2F0A1B2C3D4E5"), "18c2f0a1b2c3d4e5");
  assert.equal(toApiMessageId("msg-f:1234567"), (1234567).toString(16));
  for (const bad of [
    "",
    "../threads/1",
    "msg-f:abc",
    "thread-f:1",
    "x".repeat(30),
  ])
    assert.equal(toApiMessageId(bad), null);
  const event = parseAddonEvent({
    commonEventObject: { parameters: { action: "nonsense" } },
    gmail: { messageId: "../labels" },
  });
  assert.equal(event.action, "open");
  assert.equal(event.messageId, null);
});

// ---------- handleAddonEvent with mocked Google and a fake store ----------

type Call = { url: string; init?: RequestInit };
const fullMessage: gmail_v1.Schema$Message = {
  id: OPEN_ID,
  threadId: "18c2f0a1b2c3d000",
  labelIds: ["INBOX"],
  payload: {
    mimeType: "text/plain",
    headers: [
      { name: "From", value: "Support <help@paypa1.example>" },
      { name: "Subject", value: "Verify your account" },
    ],
    body: {
      data: Buffer.from(
        "Click https://paypa1.example/login now. Secret body text.",
      ).toString("base64url"),
    },
  },
};

function harness(
  options: {
    connection?: AddonConnection | null;
    stored?: { id: string; hasReport: boolean } | null;
    revokeOk?: boolean | "throw";
    blocked?: string | null;
  } = {},
) {
  const calls: Call[] = [];
  const log: string[] = [];
  const imported: gmail_v1.Schema$Message[] = [];
  const analyzed: { emailId: string; deepCheck?: AddonDeepCheck }[] = [];
  let stored = options.stored === undefined ? null : options.stored;
  let revokedAt: Date | null = null;
  const deps: AddonDeps = {
    appUrl: "https://mailshield.example",
    endpoint: ENDPOINT,
    probeEnabled: false,
    now: () => new Date(NOW),
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.startsWith("https://oauth2.googleapis.com/revoke")) {
        if (options.revokeOk === "throw") throw new Error("network");
        const ok = options.revokeOk ?? true;
        return { ok, status: ok ? 200 : 400, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => fullMessage };
    },
    async findConnectionByMailbox(email) {
      log.push(`findConnection:${email}`);
      return options.connection === undefined
        ? {
            id: "conn1",
            userId: "user1",
            mailboxEmail: MAILBOX,
            status: "CONNECTED",
            grantedScopes: "https://www.googleapis.com/auth/gmail.metadata",
            monitoringError: null,
          }
        : options.connection;
    },
    async findEmail(userId, connectionId, messageId) {
      log.push(`findEmail:${messageId}`);
      if (!stored) return null;
      return {
        id: stored.id,
        report: stored.hasReport
          ? {
              risk: "High",
              score: 88,
              verdict: "Phishing",
              findings: ["Sender domain imitates paypal.com."],
              scope: "Headers only",
            }
          : null,
      };
    },
    async importHeaders(userId, connectionId, message) {
      imported.push(message);
      stored = { id: "email1", hasReport: false };
      return "email1";
    },
    async analysisBlocked() {
      return options.blocked ?? null;
    },
    async analyze(userId, emailId, deepCheck) {
      analyzed.push({ emailId, deepCheck });
      stored = { id: emailId, hasReport: true };
    },
    async getRevokedAt() {
      return revokedAt;
    },
    async setRevokedAt(userId, value) {
      revokedAt = value;
    },
  };
  return { deps, calls, log, imported, analyzed };
}

function event(
  action: string | null,
  scopes: string[] = ADDON_BASE_SCOPES,
  extra: Record<string, unknown> = {},
) {
  return parseAddonEvent({
    commonEventObject: {
      hostApp: "GMAIL",
      ...(action ? { parameters: { action } } : {}),
    },
    authorizationEventObject: {
      userOAuthToken: "ya29.user-token",
      userIdToken: "id.token",
      authorizedScopes: scopes,
    },
    gmail: { messageId: OPEN_ID, threadId: "t", accessToken: "msg-token" },
    ...extra,
  });
}
const text = (value: unknown) => JSON.stringify(value);
/** The sections of a rendered card, from either response envelope. */
function sectionsOf(response: unknown): { header?: string }[] {
  const navigation = ((response as { renderActions?: { action: unknown } })
    .renderActions?.action ?? (response as { action: unknown }).action) as {
    navigations: Record<string, { sections: { header?: string }[] }>[];
  };
  const step = navigation.navigations[0];
  return (step.updateCard ?? step.pushCard).sections;
}
const withRead = [...ADDON_BASE_SCOPES, ADDON_READ_SCOPE];

test("unlinked users, other mailboxes and legacy connections get no email data", async () => {
  const cases: [AddonConnection | null, string | null, RegExp][] = [
    [null, MAILBOX, /Connect MailShield/],
    [null, null, /Connect MailShield/],
    // The lookup returned a different mailbox: assertMailboxMatches refuses it.
    [
      {
        id: "c",
        userId: "u",
        mailboxEmail: "other@example.com",
        status: "CONNECTED",
        grantedScopes: "",
        monitoringError: null,
      },
      MAILBOX,
      /Connect MailShield/,
    ],
    [
      {
        id: "c",
        userId: "u",
        mailboxEmail: MAILBOX,
        status: "CONNECTED",
        grantedScopes: "https://www.googleapis.com/auth/gmail.readonly",
        monitoringError: null,
      },
      MAILBOX,
      /Revoke and reconnect/,
    ],
    [
      {
        id: "c",
        userId: "u",
        mailboxEmail: MAILBOX,
        status: "CONNECTED",
        grantedScopes: "",
        monitoringError: "LEGACY_GMAIL_SCOPE",
      },
      MAILBOX,
      /Revoke and reconnect/,
    ],
  ];
  for (const [connection, email, expected] of cases) {
    for (const action of [null, "analyzeHeaders", "checkEmail"]) {
      const h = harness({ connection, stored: { id: "e", hasReport: true } });
      const response = await handleAddonEvent(
        event(action, withRead),
        email,
        h.deps,
      );
      assert.match(text(response), expected);
      assert.doesNotMatch(text(response), /Phishing|PayPal|88 \/ 100/);
      assert.equal(h.calls.length, 0, "no Google call for unlinked users");
      assert.ok(!h.log.some((item) => item.startsWith("findEmail")));
    }
  }
  assert.deepEqual(
    await linkAddonUser(MAILBOX, async () => ({
      id: "c",
      userId: "u",
      mailboxEmail: MAILBOX,
      status: "RECONNECT_REQUIRED",
      grantedScopes: "https://www.googleapis.com/auth/gmail.metadata",
      monitoringError: null,
    })),
    { kind: "RECONNECT" },
  );
});

test("the panel shows a stored report in words and never reads the body", async () => {
  const h = harness({ stored: { id: "email1", hasReport: true } });
  const response = await handleAddonEvent(event(null), MAILBOX, h.deps);
  const json = text(response);
  assert.match(json, /pushCard/);
  assert.match(json, /High risk · 88 \/ 100/);
  assert.match(json, /Headers only/);
  // Plain words first: a headline, one line of advice, short findings.
  assert.match(json, /Likely dangerous/);
  assert.match(json, /Looks like phishing\. Don't click links/);
  assert.match(json, /What we noticed/);
  assert.match(json, /Sender domain imitates paypal\.com\./);
  assert.match(json, /https:\/\/mailshield.example\/emails\/email1/);
  assert.match(json, /Deep check is off/);
  assert.equal(h.calls.length, 0, "a stored report needs no Gmail call");
});

test("Analyze headers reads metadata only, through the import and analysis path", async () => {
  const h = harness();
  const first = await handleAddonEvent(event(null), MAILBOX, h.deps);
  assert.match(text(first), /Not checked yet/);
  assert.match(text(first), /Analyze headers/);
  const response = await handleAddonEvent(
    event("analyzeHeaders"),
    MAILBOX,
    h.deps,
  );
  assert.match(text(response), /updateCard/);
  assert.equal(h.calls.length, 1);
  const { url, init } = h.calls[0];
  assert.match(
    url,
    new RegExp(`/gmail/v1/users/me/messages/${OPEN_ID}\\?format=metadata&`),
  );
  assert.doesNotMatch(url, /format=full|threads|history|messages\?/);
  const headers = init?.headers as Record<string, string>;
  assert.equal(headers.authorization, "Bearer ya29.user-token");
  assert.equal(headers["x-goog-gmail-access-token"], "msg-token");
  assert.equal(h.analyzed.length, 1);
  assert.equal(h.analyzed[0].deepCheck, undefined);
});

test("a blocked analysis (consent or daily limit) reads nothing from Gmail", async () => {
  for (const blocked of [
    "ANALYSIS_CONSENT_REQUIRED",
    "DAILY_ANALYSIS_LIMIT_REACHED",
  ]) {
    for (const action of ["analyzeHeaders", "checkEmail"]) {
      const h = harness({ blocked });
      const response = await handleAddonEvent(
        event(action, withRead),
        MAILBOX,
        h.deps,
      );
      assert.equal(h.calls.length, 0);
      assert.equal(h.analyzed.length, 0);
      assert.match(text(response), /Nothing was read/);
    }
  }
});

test("deep check fetches exactly the open message and stores no body, links or attachment names", async () => {
  const h = harness();
  const response = await handleAddonEvent(
    event("checkEmail", withRead),
    MAILBOX,
    h.deps,
  );
  assert.equal(h.calls.length, 1);
  assert.equal(
    h.calls[0].url,
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${OPEN_ID}?format=full`,
  );
  // What is stored goes through the header-only parser.
  assert.equal(h.imported.length, 1);
  const storedRow = parseGmailMetadata(h.imported[0]);
  assert.equal(storedRow.plainTextBody, "");
  assert.deepEqual(storedRow.extractedLinks, []);
  assert.deepEqual(storedRow.attachments, []);
  // The body exists only in memory, for the analysis.
  assert.equal(h.analyzed.length, 1);
  assert.match(h.analyzed[0].deepCheck!.body, /Secret body text/);
  assert.equal(h.analyzed[0].deepCheck!.consentAt.getTime(), NOW);
  assert.doesNotMatch(
    text(response),
    /Secret body text|paypa1\.example\/login/,
  );
  assert.match(text(response), /Deep check complete/);
});

test("deep check without the read scope asks Google instead of reading", async () => {
  for (const action of ["checkEmail", "deepCheckOn"]) {
    const h = harness();
    const response = await handleAddonEvent(event(action), MAILBOX, h.deps);
    assert.match(
      text(response),
      /MailShield needs your permission to turn on deep check/,
    );
    assert.match(text(response), /"key":"action","value":"grantDeepCheck"/);
    assert.ok(!("requesting_google_scopes" in response));
    assert.equal(h.calls.length, 0);
  }
  {
    const h = harness();
    const response = await handleAddonEvent(
      event("grantDeepCheck"),
      MAILBOX,
      h.deps,
    );
    assert.deepEqual(response, {
      requesting_google_scopes: { scopes: [ADDON_READ_SCOPE] },
    });
    assert.equal(h.calls.length, 0);
  }
  {
    // Google repeats grantDeepCheck after consent, now with the read scope.
    const h = harness();
    const response = await handleAddonEvent(
      event("grantDeepCheck", withRead),
      MAILBOX,
      h.deps,
    );
    assert.match(text(response), /Deep check is on/);
    assert.equal(h.calls.length, 0);
  }
  const h = harness();
  const response = await handleAddonEvent(
    event("grantHeaders", [ADDON_BASE_SCOPES[0]]),
    MAILBOX,
    h.deps,
  );
  const requested = (
    response as { requesting_google_scopes: { scopes: string[] } }
  ).requesting_google_scopes.scopes;
  assert.ok(!requested.includes(ADDON_READ_SCOPE), "never asked at panel open");
});

test("a missing basic permission is named on a card, never requested in a loop", async () => {
  for (const action of [
    null,
    "open",
    "deepCheckOn",
    "deepCheckOff",
    "checkEmail",
  ]) {
    const h = harness();
    const response = await handleAddonEvent(
      event(action, [ADDON_BASE_SCOPES[0]]),
      MAILBOX,
      h.deps,
    );
    assert.ok(!("requesting_google_scopes" in response), String(action));
    // The "Google has not granted" section names exactly the missing ones.
    const missingSection = text(
      sectionsOf(response).find(
        (section) => section.header === "Google has not granted",
      ),
    );
    assert.match(missingSection, /View your email message metadata/);
    assert.match(missingSection, /See your primary Google Account email/);
    assert.doesNotMatch(missingSection, /Run as a Gmail add-on/);
    assert.match(
      text(response),
      /Leave unticked.{0,40}"text":"‎View your email messages when/,
    );
    assert.match(text(response), /"key":"action","value":"grantHeaders"/);
    assert.equal(h.calls.length, 0);
  }
  // Pressing Give permission asks Google for exactly the missing ones.
  const response = await handleAddonEvent(
    event("grantHeaders", [ADDON_BASE_SCOPES[0]]),
    MAILBOX,
    harness().deps,
  );
  assert.deepEqual(response, {
    requesting_google_scopes: { scopes: ADDON_BASE_SCOPES.slice(1) },
  });
  // Once granted, grantHeaders just shows the panel.
  const granted = await handleAddonEvent(
    event("grantHeaders"),
    MAILBOX,
    harness().deps,
  );
  assert.match(text(granted), /Deep check is off/);
});

test("the toggle state comes from authorizedScopes only", async () => {
  {
    const off = await handleAddonEvent(event(null), MAILBOX, harness().deps);
    assert.match(text(off), /Deep check is off/);
    assert.doesNotMatch(text(off), /Check this email/);
    const on = await handleAddonEvent(
      event(null, withRead),
      MAILBOX,
      harness().deps,
    );
    assert.match(text(on), /Deep check is on/);
    assert.match(text(on), /Check this email/);
    assert.match(text(on), /Turn off deep check/);
  }
});

/** Presses a button from a card, as Gmail would: same action and parameters. */
function pressFrom(card: unknown, action: string, scopes: string[]) {
  const buttonsFound = [...text(card).matchAll(/"parameters":(\[[^\]]*\])/g)]
    .map((match) =>
      Object.fromEntries(
        (JSON.parse(match[1]) as { key: string; value: string }[]).map(
          (item) => [item.key, item.value],
        ),
      ),
    )
    .filter((parameters) => parameters.action === action);
  assert.equal(buttonsFound.length, 1, `one ${action} button`);
  return event(action, scopes, {
    commonEventObject: { hostApp: "GMAIL", parameters: buttonsFound[0] },
  });
}

test("Turn off first says which boxes to tick, then revokes and asks for headers at once", async () => {
  const h = harness();
  const guide = await handleAddonEvent(
    event("deepCheckOff", withRead),
    MAILBOX,
    h.deps,
  );
  assert.equal(h.calls.length, 0, "nothing revoked before confirming");
  assert.match(
    text(guide),
    /Leave unticked.{0,40}"text":"‎View your email messages when/,
  );
  assert.match(text(guide), /Tick‎","text":"‎View your email message metadata/);
  assert.match(text(guide), /Do not press Select all/);

  const confirm = pressFrom(guide, "confirmDeepCheckOff", withRead);
  const done = await handleAddonEvent(confirm, MAILBOX, h.deps);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, "https://oauth2.googleapis.com/revoke");
  assert.equal(h.calls[0].init?.method, "POST");
  assert.equal(String(h.calls[0].init?.body), "token=ya29.user-token");
  // Revoking drops the whole grant, so Google is asked for header access
  // again at once, on the same email. Never for the read scope.
  assert.deepEqual(done, {
    requesting_google_scopes: { scopes: ADDON_BASE_SCOPES },
  });

  // Google repeats the same action after consent. Read box left unticked:
  // OFF is confirmed from Google's state, nothing revoked again.
  const unticked = { ...confirm, authorizedScopes: ADDON_BASE_SCOPES };
  const off = await handleAddonEvent(unticked, MAILBOX, h.deps);
  assert.equal(h.calls.length, 1, "no second revoke");
  assert.match(text(off), /Google removed MailShield's read access/);
  assert.match(text(off), /Turn on deep check/);

  // Read box ticked again: no loop. The user is told, nothing is revoked,
  // and a fresh press from the new card revokes again.
  const ticked = await handleAddonEvent(confirm, MAILBOX, h.deps);
  assert.equal(h.calls.length, 1, "a repeat never revokes");
  assert.match(text(ticked), /Deep check is still on/);
  const again = await handleAddonEvent(
    pressFrom(ticked, "confirmDeepCheckOff", withRead),
    MAILBOX,
    h.deps,
  );
  assert.equal(h.calls.length, 2);
  assert.deepEqual(again, {
    requesting_google_scopes: { scopes: ADDON_BASE_SCOPES },
  });

  for (const revokeOk of [false, "throw"] as const) {
    const f = harness({ revokeOk });
    const failed = await handleAddonEvent(
      pressFrom(
        await handleAddonEvent(
          event("deepCheckOff", withRead),
          MAILBOX,
          f.deps,
        ),
        "confirmDeepCheckOff",
        withRead,
      ),
      MAILBOX,
      f.deps,
    );
    assert.match(text(failed), /did not confirm/);
    assert.match(text(failed), /myaccount.google.com\/connections/);
    assert.doesNotMatch(text(failed), /Read access removed/);
    assert.match(text(failed), /Deep check is on/);
  }
});

test("deep check stays on after a check: Google is asked again only by the switch", async () => {
  const h = harness();
  const response = await handleAddonEvent(
    event("checkEmail", withRead),
    MAILBOX,
    h.deps,
  );
  assert.deepEqual(
    h.calls.map((call) => call.url.split("?")[0]),
    [`https://gmail.googleapis.com/gmail/v1/users/me/messages/${OPEN_ID}`],
    "no revoke after a check",
  );
  assert.ok(!("requesting_google_scopes" in response));
  assert.match(text(response), /Deep check complete/);
  assert.match(text(response), /Deep check is on/);
  assert.doesNotMatch(text(response), /Turn off after each check/);
});

test("the Phase 0 probe is off unless explicitly enabled", async () => {
  const h = harness();
  const response = await handleAddonEvent(
    event("probe", withRead, {
      commonEventObject: {
        parameters: { action: "probe" },
        formInputs: {
          probeMessageId: { stringInputs: { value: ["18c2f0a1b2c3ffff"] } },
        },
      },
    }),
    MAILBOX,
    h.deps,
  );
  assert.equal(h.calls.length, 0);
  assert.match(text(response), /not available/);
});

test("the deployment file lists exactly the allowed add-on scopes", async () => {
  const deployment = JSON.parse(
    await readFile("addon/deployment.template.json", "utf8"),
  );
  assert.deepEqual(
    [...deployment.oauthScopes].sort(),
    [...ADDON_DEPLOYMENT_SCOPES].sort(),
  );
  for (const scope of deployment.oauthScopes) {
    assert.ok(ADDON_ALLOWED_SCOPES.includes(scope), scope);
    assert.ok(!ADDON_FORBIDDEN_SCOPES.includes(scope), scope);
  }
  assert.equal(
    deployment.addOns.gmail.contextualTriggers[0].onTriggerFunction,
    "{{ADDON_ENDPOINT_URL}}",
  );
  assert.equal(
    deployment.addOns.httpOptions.authorizationHeader,
    "SYSTEM_ID_TOKEN",
  );
});

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(entry.name) ? [path] : [];
    }),
  );
  return nested.flat();
}

test("add-on code has no Gmail write, list, thread or history call and no broad scope", async () => {
  const files = [
    ...(await sourceFiles(join("lib", "addon"))),
    ...(await sourceFiles(join("app", "api", "addon"))),
  ];
  assert.ok(files.length >= 8, "add-on sources found");
  const forbidden = [
    /users\/me\/(threads|history|labels|drafts|settings)/,
    /messages\/[^"'`\s]*\/(modify|trash|untrash|send|import)/,
    /messages\/(batchModify|batchDelete|send|import)/,
    /users\.(messages|threads|history|labels|drafts)\.\w+\(/,
    /auth\/gmail\.(modify|readonly|labels|send|compose|insert|metadata)"/,
    /mail\.google\.com\/"/,
    /console\.(log|info|warn|error|debug)\(/,
  ];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    if (file.endsWith(join("addon", "scopes.ts"))) continue;
    for (const pattern of forbidden) {
      // The Phase 0 trace logs names only; see its own test.
      if (
        file.endsWith(join("addon", "diagnostics.ts")) &&
        pattern.source.startsWith("console")
      )
        continue;
      assert.doesNotMatch(source, pattern, file);
    }
  }
});

test("the Phase 0 trace holds names only, never tokens or IDs", async () => {
  const raw = {
    commonEventObject: {
      hostApp: "GMAIL",
      parameters: { action: "deepCheckOn" },
    },
    authorizationEventObject: {
      userOAuthToken: "ya29.user-token",
      userIdToken: "id.token",
      authorizedScopes: withRead,
    },
    gmail: { messageId: OPEN_ID, threadId: "t", accessToken: "msg-token" },
  };
  const parsed = parseAddonEvent(raw);
  const response = await handleAddonEvent(parsed, MAILBOX, harness().deps);
  const line = describeAddonRequest(raw, parsed, response);
  assert.doesNotMatch(line, /ya29|id\.token|msg-token|student@|"t"/);
  assert.ok(!line.includes(OPEN_ID));
  const trace = JSON.parse(line);
  assert.equal(trace.action, "deepCheckOn");
  assert.ok(trace.scopes.includes("gmail.addons.current.message.readonly"));
  assert.match(trace.response, /^updateCard:on/);
});

test("the panel never says safe when the verdict or score points the other way", () => {
  const headline = (report: Partial<PanelReport>) => {
    const json = JSON.stringify(
      panelCard({
        endpoint: ENDPOINT,
        reportUrl: null,
        deepCheck: false,
        report: {
          risk: "Low",
          score: 5,
          verdict: "Legitimate",
          findings: [],
          scope: "Deep check",
          ...report,
        },
      }),
    );
    return /<b>([^<]+)<\/b><\/font>/.exec(json)![1];
  };
  // The free-iPhone email: LOW 39, but the AI called it a scam.
  assert.equal(
    headline({ score: 39, verdict: "Scam", scope: "Headers only" }),
    "Suspicious",
  );
  assert.equal(headline({ score: 30 }), "Probably fine");
  assert.equal(headline({ scope: "Headers only" }), "No warning signs");
  assert.equal(headline({}), "Looks safe");
  assert.equal(headline({ risk: "Medium", score: 48 }), "Suspicious");
  assert.equal(headline({ risk: "High", score: 88 }), "Likely dangerous");
  assert.equal(headline({ risk: "Inconclusive" }), "Not sure yet");
});
