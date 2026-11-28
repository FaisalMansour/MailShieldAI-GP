import test from "node:test";
import assert from "node:assert/strict";
import { parseGmailMetadata, METADATA_HEADERS } from "../lib/gmail/parser";
import {
  deepCheckScopeError,
  hasMonitoringScope,
  GMAIL_METADATA_SCOPE,
  GMAIL_MODIFY_SCOPE,
  GMAIL_READONLY_SCOPE,
} from "../lib/gmail/scopes";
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

test("monitoring accepts metadata, readonly, or modify scopes", () => {
  assert.equal(hasMonitoringScope(GMAIL_METADATA_SCOPE), true);
  assert.equal(hasMonitoringScope(`openid ${GMAIL_READONLY_SCOPE}`), true);
  assert.equal(hasMonitoringScope(GMAIL_MODIFY_SCOPE), true);
  assert.equal(hasMonitoringScope("openid email"), false);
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
