import test from "node:test";
import assert from "node:assert/strict";
import { parseGmailMetadata, METADATA_HEADERS } from "../lib/gmail/parser";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  connectionScopeState,
  deepCheckScopeError,
  hasMonitoringScope,
  isLegacyBroadConnection,
  monitoringScopeError,
  GMAIL_METADATA_SCOPE,
  GMAIL_READONLY_SCOPE,
} from "../lib/gmail/scopes";
import {
  LEGACY_BODY_WHERE,
  purgedBodyData,
  purgeMode,
} from "../lib/privacy/purge";
import { runDeterministicChecks } from "../lib/analysis/deterministic";
import type { AnalysisEmail } from "../lib/analysis/types";

const headers = [
  { name: "From", value: '"PayPal Support" <service@paypa1-support.top>' },
  { name: "Subject", value: "RE: Your account is limited" },
  { name: "Message-ID", value: "<a81f@mailer-x.ru>" },
  { name: "Authentication-Results", value: "mx.google.com; spf=fail" },
  { name: "X-Mailer", value: "PHPMailer 6.0" },
];

test("header-only parse never keeps body, links, or attachments", () => {
  const parsed = parseGmailMetadata({
    id: "m1",
    threadId: "t1",
    payload: {
      headers,
      // Even if Gmail ever returned content, header-only parsing ignores it.
      mimeType: "multipart/mixed",
      parts: [
        {
          mimeType: "text/plain",
          body: {
            data: Buffer.from("secret body https://evil.test").toString(
              "base64url",
            ),
          },
        },
        { filename: "invoice.pdf.exe", mimeType: "application/octet-stream" },
      ],
    },
  });
  assert.equal(parsed.plainTextBody, "");
  assert.deepEqual(parsed.extractedLinks, []);
  assert.deepEqual(parsed.attachments, []);
  assert.equal(parsed.contentTruncated, false);
  assert.equal(parsed.sender, headers[0].value);
  assert.equal(parsed.selectedHeaders.xMailer, "PHPMailer 6.0");
  assert.equal(parsed.selectedHeaders.inReplyTo, null);
  assert.ok(METADATA_HEADERS.includes("In-Reply-To"));
});

const GMAIL_MODIFY_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

test("monitoring runs only on a strictly header-only connection", () => {
  assert.equal(hasMonitoringScope(GMAIL_METADATA_SCOPE), true);
  assert.equal(hasMonitoringScope(`openid ${GMAIL_METADATA_SCOPE}`), true);
  assert.equal(monitoringScopeError(GMAIL_METADATA_SCOPE), null);
  // Older builds: readonly or modify, alone or merged with metadata.
  for (const legacy of [
    GMAIL_READONLY_SCOPE,
    GMAIL_MODIFY_SCOPE,
    `${GMAIL_METADATA_SCOPE} ${GMAIL_READONLY_SCOPE}`,
    `${GMAIL_METADATA_SCOPE} ${GMAIL_MODIFY_SCOPE}`,
    `${GMAIL_METADATA_SCOPE} https://mail.google.com/`,
  ]) {
    assert.equal(hasMonitoringScope(legacy), false, legacy);
    assert.equal(isLegacyBroadConnection(legacy), true, legacy);
    assert.equal(connectionScopeState(legacy), "LEGACY_BROAD", legacy);
    assert.equal(monitoringScopeError(legacy), "LEGACY_GMAIL_SCOPE", legacy);
  }
  for (const missing of ["", "openid email", null, undefined]) {
    assert.equal(connectionScopeState(missing), "MISSING");
    assert.equal(isLegacyBroadConnection(missing), false);
    assert.equal(monitoringScopeError(missing), "GMAIL_SCOPE_NOT_GRANTED");
  }
});

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory())
        return entry.name === "generated" ? [] : sourceFiles(path);
      return /\.tsx?$/.test(entry.name) ? [path] : [];
    }),
  );
  return nested.flat();
}

test("no code calls a Gmail write method or requests gmail.modify", async () => {
  const files = [...(await sourceFiles("lib")), ...(await sourceFiles("app"))];
  assert.ok(files.length > 20);
  // The Gmail add-on (Task B8) is covered too.
  assert.ok(files.some((file) => file.startsWith(join("lib", "addon"))));
  assert.ok(files.some((file) => file.startsWith(join("app", "api", "addon"))));
  const writeCall =
    /users\.(messages|threads)\.(modify|batchModify|batchDelete|send|trash|untrash|delete|insert|import)\(|users\.labels\.(create|patch|update|delete)\(|users\.drafts\.|users\.settings\./;
  for (const file of files) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, writeCall, file);
    if (!file.endsWith(join("gmail", "scopes.ts")))
      assert.doesNotMatch(source, /auth\/gmail\.modify/, file);
  }
});

test("legacy body purge targets only full-content Gmail rows and defaults to a dry run", () => {
  assert.deepEqual(LEGACY_BODY_WHERE, {
    source: "GMAIL",
    contentScope: "FULL",
  });
  assert.deepEqual(purgedBodyData(), {
    plainTextBody: "",
    extractedLinks: [],
    contentTruncated: false,
    contentScope: "HEADERS_ONLY",
  });
  assert.equal(purgeMode([]), "DRY_RUN");
  assert.equal(purgeMode(["--dry-run"]), "DRY_RUN");
  assert.equal(purgeMode(["confirm"]), "DRY_RUN");
  assert.equal(purgeMode(["--confirm"]), "CONFIRM");
});

test("deep-check token must be readonly and must not carry metadata", () => {
  assert.equal(deepCheckScopeError(GMAIL_READONLY_SCOPE), null);
  assert.equal(
    deepCheckScopeError(GMAIL_METADATA_SCOPE),
    "GMAIL_SCOPE_NOT_GRANTED",
  );
  assert.equal(
    deepCheckScopeError(`${GMAIL_READONLY_SCOPE} ${GMAIL_METADATA_SCOPE}`),
    "DEEP_CHECK_SCOPE_CONFLICT",
  );
  assert.equal(deepCheckScopeError(undefined), "GMAIL_SCOPE_NOT_GRANTED");
});

function headerEmail(
  overrides: Partial<AnalysisEmail> & {
    headers?: Record<string, string | null>;
  },
): AnalysisEmail {
  return {
    contentScope: "HEADERS_ONLY",
    sender: '"PayPal Support" <service@paypa1-support.top>',
    replyTo: null,
    subject: "RE: Your account is limited",
    body: "",
    links: [],
    attachments: [],
    ...overrides,
    headers: {
      messageId: "<a81f@mailer-x.ru>",
      inReplyTo: null,
      references: null,
      ...overrides.headers,
    },
  };
}

test("header checks flag a fake reply and a look-alike Message-ID mismatch", () => {
  const ids = runDeterministicChecks(headerEmail({})).findings.map(
    (item) => item.checkId,
  );
  assert.ok(ids.includes("header.fake_reply"));
  assert.ok(ids.includes("header.message_id_domain_mismatch"));
});

test("real replies and legacy rows without reply headers are not flagged", () => {
  const reply = runDeterministicChecks(
    headerEmail({ headers: { inReplyTo: "<orig@paypal.com>" } }),
  ).findings.map((item) => item.checkId);
  assert.ok(!reply.includes("header.fake_reply"));

  const legacy = runDeterministicChecks({
    ...headerEmail({}),
    headers: { messageId: "<x@example.com>" },
  }).findings.map((item) => item.checkId);
  assert.ok(!legacy.includes("header.fake_reply"));
});
