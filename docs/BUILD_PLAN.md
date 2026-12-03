# MailShield AI — Build Plan for Coding Agents

Read this whole file before changing anything. Work through the tasks **in order**, one task per session unless told otherwise. Stop and ask the human at every step marked **HUMAN** or **ASK**.

---

## 1. Project summary

MailShield AI detects phishing in Gmail.

- **Stack:** Next.js (App Router) · Prisma 7 + Neon Postgres · Vercel (production deploys from `main`) · AI analysis via DeepSeek through the OpenAI-compatible SDK (`lib/analysis/provider.ts`).
- **Next.js warning:** this Next.js version has breaking changes. Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (see `AGENTS.md`).
- **Repo:** `github.com/FaisalMansour/MailShieldAI-GP` (public).

## 2. Privacy invariants (never weaken these)

1. Gmail connects with **`gmail.metadata` only**. Sync and monitoring fetch messages with `format: "metadata"`, which returns headers only (`lib/gmail/sync.ts` → `fetchHeaders`).
2. Full message content is read **only** through the per-email **Deep check**:
   - the user ticks an agreement checkbox and presses **Allow and run deep check**,
   - a one-time `gmail.readonly` token is requested with `access_type: "online"` (no refresh token) and `include_granted_scopes: false`,
   - exactly one message is read, analyzed in memory, and its body is discarded,
   - only the report is stored (`AnalysisReport.analysisScope = "DEEP_CHECK"`, `deepCheckConsentAt`).
3. **Never** store Gmail email bodies, links, or attachment names from monitoring. `StoredEmail.contentScope = "HEADERS_ONLY"` for Gmail rows.
4. **Never** log email content, subjects, or OAuth tokens.
5. **Do not revoke** the deep-check token via `oauth2.googleapis.com/revoke`. Google's revoke can remove the app's entire grant for the user, which would also kill header-only monitoring. The token is never persisted and expires on its own. (The only deliberate revoke is **Disconnect**, and **Revoke and reconnect** for legacy broad grants, where removing the whole grant is the goal.)
6. A token that includes `gmail.metadata` cannot fetch `format: "full"` (Google rejects it). Keep the deep-check token separate (`deepCheckScopeError` in `lib/gmail/scopes.ts`).
7. **No Gmail write scopes.** MailShield never requests `gmail.modify` or any scope that can change, send, or delete mail. The monitoring connection must hold `gmail.metadata` and nothing broader; a connection holding `gmail.readonly`, `gmail.modify`, or full mail access is legacy and is paused until it is revoked and reconnected. Users are warned in the app and by privacy-minimal alert emails (Task B1.5), never by changing their mailbox.

## 3. Current state (as of 2026-11-28)

- **Tasks A2 and A3 are done.** `main` is at commit `278b01f` (header-only access + deep check), deployed to Vercel production. All migrations up to `20261128120000_header_only_deep_check` are applied to production. The human ran the A3 live test.
- **Update 2026-11-29:** B1, C1 and C2 are committed (`1da939c`). C4 (verifier) and the `sender.brand_in_subject` rule with the header-only "Inconclusive" label are built in the working tree, not committed. Next: C3.
- Part B is in progress. B1 is built in the working tree (not committed yet).
- **Part C: C1 and C2 are built in the working tree (not committed yet).** Migration `20261128180000_trust_signals_gmail_labels` is not applied to production yet. Live run 2026-11-29 (deepseek-flash, 24 cases × 3): 0 false positives, threat recall 0.9 (missed `threat-google-drive-share-abuse`, scored 27 because the full brand credit cancelled the risk), score spread ≤ 10, about $0.0018 per email, 5.9 s mean latency. Fixed by shrinking brand trust to −5 when risk evidence exists; that case now scores 47 (MEDIUM) with the same AI answer.
- **Production data was reset on 2026-11-28:** every table except `_prisma_migrations` was emptied, and the one stored Google grant was revoked. Everyone signs up again from scratch. A copy of the old data is in the Neon branch `backup-before-reset-2026-11-28` (`br-young-union-b2elc8zz`, no compute); delete it when no longer needed.
- The list below is the state before A2 and is kept for history.
- **Implemented but NOT committed** before A2 (now committed in `278b01f`):
  - `lib/gmail/scopes.ts`, `lib/gmail/deep-check.ts`, `app/api/gmail/deep-check/route.ts`
  - header-only parser (`parseGmailMetadata`, `METADATA_HEADERS` in `lib/gmail/parser.ts`)
  - header-only sync (`lib/gmail/sync.ts`), deep-check branch in `app/api/gmail/callback/route.ts`
  - analysis scope handling (`lib/analysis/analyze.ts`, `provider.ts`, `prompt.ts`, `types.ts`, new header checks in `deterministic.ts`)
  - email page deep-check consent UI (`app/emails/[id]/page.tsx`, `app/globals.css`)
  - migration `prisma/migrations/20261128120000_header_only_deep_check` (adds `StoredEmail.contentScope`, `AnalysisReport.analysisScope`, `AnalysisReport.deepCheckConsentAt`); **not yet applied** to production
  - `tests/privacy.test.ts`; README "Privacy model" section
  - typecheck, lint, and all 36 tests passed when last run
- Production Vercel is **missing** the Pub/Sub env vars (see Task A1).
- No scheduler calls `/api/gmail/maintenance` yet (see Task A1).
- Untracked folders `docs/university/`, `.presentation-build/`, `output/`, `tmp/` are private or local. Never commit them (`.presentation-build/`, `output/`, `tmp/` are already in `.gitignore`).

## 4. Working rules

- Keep changes minimal and focused on the current task. Match the existing code style.
- Add or extend tests in `tests/*.test.ts` for every behavior change.
- Before finishing any task, run and pass all of these:
  - `npm run typecheck`
  - `npm run lint`
  - `npm test`
  - `npx prettier --check <changed files>`
- **Do not commit or push unless the human asks.** When committing, write a clear message and **do not add AI co-author or "Generated with" lines**.
- Never commit `.env*` files or secrets. Never print secret values. Mask connection strings.
- Database migrations against Neon touch **production data**. Run `npx prisma migrate status` first, show the result, and **ASK** before `migrate deploy`.
- On this Windows machine, outbound Postgres connections may be blocked by a sandbox. Prisma commands against Neon may need to run outside it.
- Vercel Hobby cron jobs run at most **once per day**. Use the external scheduler from Task A1 for the 15-minute maintenance call.

## 5. Open decisions (ASK the human if a task depends on them)

1. ~~**Warning labels:** keep the optional `gmail.modify` upgrade, or remove it.~~ **Decided 2026-11-28: remove `gmail.modify` completely** (privacy is the priority). Warnings move to alert emails sent by MailShield itself (Task B1.5).
2. ~~Confirm that `DATABASE_URL` in `.env.local` is the same Neon endpoint as Vercel production.~~ **Confirmed 2026-11-28** (`ep-crimson-art-…`, eu-central-1).
3. ~~**Alert email sender (B1.5).**~~ **Decided 2026-11-28:** the human owns no domain, so alerts are sent through Gmail SMTP from a dedicated MailShield Gmail account (free, 500 emails/day). If a domain is added later (for example a free GitHub Student Pack domain), switch to Resend with SPF, DKIM, and DMARC.

---

# Part A: get the current build live

### Task A1 (HUMAN, console setup; the agent must not do this)

The human does these steps; the agent may only explain them if asked.

1. **Google Cloud → Google Auth Platform → Data Access:** add the scopes `gmail.metadata` and `gmail.readonly` (after B1 ships, remove `gmail.modify` from Data Access). Keep the app in **Testing** and add test users.
2. Enable the Gmail API and Pub/Sub API. Link billing and set a $1 budget alert.
3. **Pub/Sub:**
   - Create the topic `mailshield-gmail` and grant **Pub/Sub Publisher** to `gmail-api-push@system.gserviceaccount.com`.
   - Create the service account `mailshield-push`.
   - Create the push subscription `mailshield-gmail-push`. Endpoint: `https://<domain>/api/gmail/pubsub`. Turn on authentication with `mailshield-push`, with audience equal to the endpoint.
4. **Vercel production env vars:**
   - `GMAIL_PUBSUB_TOPIC`
   - `GMAIL_PUBSUB_SUBSCRIPTION`
   - `GMAIL_PUBSUB_ENDPOINT`
   - `GMAIL_PUBSUB_AUDIENCE`
   - `GMAIL_PUBSUB_SERVICE_ACCOUNT`
   - `MONITORING_CRON_SECRET` (32+ characters)
   - `MONITORING_RECOVERY_MINUTES=15`
   - Also verify `APP_URL` / `AUTH_URL` are the live domain.
5. **Scheduler:** Google Cloud Scheduler or cron-job.org sends a `POST` to `https://<domain>/api/gmail/maintenance` every 15 minutes with the header `Authorization: Bearer <MONITORING_CRON_SECRET>`.

### Task A2: ship the header-only and deep-check build

1. Run all checks from §4 and fix only genuine issues.
2. Run `npx prisma migrate status`, show the result, and **ASK** the human to confirm the target database. After confirmation, run `npx prisma migrate deploy`.
3. **ASK** before committing. Then commit everything except the folders listed in §3, and push to `main`.
4. Report the Vercel deployment status for the pushed commit:
   `gh api repos/FaisalMansour/MailShieldAI-GP/commits/<sha>/status`

**Done when:** the migration is applied, the commit is on `main`, and the Vercel status is `success`.

### Task A3 (HUMAN, live test)

The agent gives the human this checklist and waits for results:

| #   | Action                                                                                                            | Expected                                                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1   | Disconnect Gmail, then Connect Gmail                                                                              | The consent screen says "View your email message metadata … but not the email body"                                          |
| 2   | Enable AI consent, then click **Enable monitoring**                                                               | Monitoring is enabled and a watch expiry date is shown                                                                       |
| 3   | Send yourself an email with the subject `RE: urgent invoice`                                                      | It appears within about 1 minute without pressing Sync. The body area says "Header-only mode"                                |
| 4   | Open the report                                                                                                   | "Content analyzed: Headers only", and the `header.fake_reply` finding is present                                             |
| 5   | Tick the agreement, then click **Allow and run deep check**                                                       | A separate Google prompt appears, then "Deep check complete", and the report shows "Deep check". The body is still not shown |
| 6   | Start a deep check, then press Cancel at Google                                                                   | "You did not allow one-time read access…"                                                                                    |
| 7   | Open the diagnostics page                                                                                         | The push notification and the sync run are listed                                                                            |
| 8   | Neon SQL: `select "contentScope", length("plainTextBody") from "StoredEmail" order by "importedAt" desc limit 5;` | `HEADERS_ONLY`, `0`                                                                                                          |
| 9   | After 15 minutes, check the scheduler history                                                                     | The maintenance call returned HTTP 200                                                                                       |

If anything fails, debug that failure before starting Part B.

---

# Part B: build the roadmap (in order)

### Task B1: strict header-only enforcement and removal of `gmail.modify` (about 1 day)

- **Remove Gmail warning labels:** delete `lib/gmail/labels.ts`, the `/api/gmail/upgrade` route, the `upgrade` OAuth flow, the label helpers in `monitor-core.ts`, and all label UI. Leave the old label columns in the schema (dropping them is a later cleanup migration). Labels already applied in users' Gmail stay until the user deletes them; MailShield can no longer remove them.
- **Scope gate:** monitoring and sync run only when the connection holds `gmail.metadata` and no broad scope (`gmail.readonly`, `gmail.modify`, `https://mail.google.com/`). A legacy broad connection:
  - has automatic monitoring paused (`monitoringError = "LEGACY_GMAIL_SCOPE"`), and push, maintenance, and manual sync refuse it,
  - shows a workspace banner: "Your Gmail connection uses an older, broader permission. Reconnect to switch to header-only access.", with a **Revoke and reconnect** button that revokes the old grant at Google and starts a fresh header-only connect.
- The connect flow uses `include_granted_scopes: false`, and the callback stores only the scopes on the new token (no merging with old scopes), so a past deep-check grant can never widen the monitoring token.
- Add `scripts/purge-legacy-bodies.ts`:
  - The default is a dry run that prints counts only.
  - With `--confirm`, it blanks `plainTextBody` and `extractedLinks`, deletes `EmailAttachment` rows, and sets `contentScope = 'HEADERS_ONLY'`, for `StoredEmail` rows where `source = GMAIL` and `contentScope = 'FULL'`.
  - Running it against production is a **ASK** step.
- Tests for the scope gate.

### Task B1.5: privacy-minimal alert emails (about 1½ days)

> **Shelved 2026-11-28** by the human. Do not start until asked. Focus moved to analysis accuracy.

- **HUMAN:** create a new Gmail account used only for alerts (for example `mailshield.alerts@gmail.com`), turn on 2-Step Verification, create an app password, and set `ALERT_SMTP_USER` and `ALERT_SMTP_APP_PASSWORD` in Vercel. Never commit or log them.
- Send with `nodemailer` through `smtp.gmail.com:465` (TLS). Keep the sender behind a small interface so Resend can replace it later without other changes.
- Opt-in per user, off by default. Sends for HIGH risk by default; MEDIUM is optional. Recipient is the connected mailbox only.
- **The alert contains only:** risk level, sender **domain**, and received time. **Never** the subject, body, sender local part, links, or attachment names. **No clickable links**; the text says "Open MailShield from your bookmarks" and "MailShield alerts never contain links."
- At most one alert per email, at most 5 per hour per user; extra alerts are combined into one summary.
- **Loop guard:** monitoring skips MailShield's own alerts (the From address equals `ALERT_SMTP_USER`, the `X-MailShield-Alert` header is present, and DKIM passes for `gmail.com`). They are never stored or analyzed.
- **Anti-spoofing note:** anyone can register a look-alike Gmail address, so the in-app settings show the exact alert address and tell users to trust only that one.
- A send failure never fails the analysis. Never log the recipient address or alert body.
- Add the email provider to the subprocessor table in B6, and to the B2 access log as `ALERT_EMAIL_SENT`.
- Tests: alert body contains no subject, no local part, and no URL; the loop guard; the rate limit.

### Task B2: user-visible access log (1–2 days)

- **Prisma model `AccessEvent`:**
  - `id`, `userId`
  - `action` enum: `GMAIL_HEADERS_FETCHED`, `DEEP_CHECK_CONSENTED`, `DEEP_CHECK_MESSAGE_READ`, `AI_ANALYSIS_SENT`, `ALERT_EMAIL_SENT`, `MONITORING_ENABLED`, `MONITORING_DISABLED`, `GMAIL_CONNECTED`, `GMAIL_DISCONNECTED`, `DATA_DELETED`
  - `trigger` enum: `USER`, `MONITORING`, `PUSH`, `MAINTENANCE`
  - `messageRef`: sha256 of `gmailMessageId + userId`, never the raw ID
  - `senderDomain`
  - `fields`: JSON list of field **names** only, never values
  - `createdAt`
  - Append-only. Rows are deleted together with the account.
- `lib/audit.ts` exports `logAccess()`. Call it at:
  - every Gmail header fetch
  - the deep-check read
  - every AI provider call
  - every alert email sent
  - connect, disconnect, monitoring on/off, and data deletion
- **Never** log content, subjects, or tokens.
- `/activity` page: the last 200 events, with filters and CSV export.
- Migration and tests. The tests must prove `logAccess` never receives content.

### Task B3: the external AI never sees raw content (about 2 days)

- `lib/privacy/redact.ts` replaces:
  - names after greetings → `[NAME]`
  - email addresses → `[EMAIL]`
  - phone numbers → `[PHONE]`
  - IBAN, card, and account-like numbers → `[NUMBER]`
  - money amounts → `[AMOUNT]`
- For `DEEP_CHECK`, send the AI only:
  - deterministic findings
  - URLs with their visible text
  - attachment metadata
  - headers
  - the first 1,500 characters of the **redacted** body
- Update the prompt to explain the redaction tokens and bump `PROMPT_VERSION`.
- Add the limitation "Body excerpt was redacted before AI analysis."
- Tests with realistic phishing fixtures. Assert that the provider input never contains an unredacted email address or number from the fixture.

### Task B4: sender intelligence (3–4 days)

1. **Prisma `SenderProfile`:**
   - fields: `userId`, `address`, `domain`, `displayName`, `firstSeenAt`, `lastSeenAt`, `messageCount`, `lastReceivedHost`
   - unique on (`userId`, `address`)
   - updated in `persistMessage`
2. **New checks in `deterministic.ts`** (bump `CHECK_VERSION`):
   - `sender.first_time` (LOW)
   - `sender.display_name_impersonation` (HIGH): a known display name arrives from a new address or domain
   - `sender.lookalike_of_own_domain` (HIGH): edit distance ≤ 2 or homoglyphs compared with the user's mailbox domain
   - `header.reply_to_freemail` (MEDIUM): Reply-To is a free mail provider while From is a corporate domain
3. **`lib/intel/domain.ts`:**
   - RDAP registration date from `https://rdap.org/domain/<domain>`
   - MX, SPF, and DMARC lookups via `node:dns/promises`
   - cache in `DomainIntel` for 7 days
   - 3-second timeout; a lookup failure must never fail the analysis
   - checks: `domain.newly_registered` (younger than 30 days, HIGH), `domain.no_mx` (MEDIUM), `domain.no_dmarc` (LOW)
4. Pass the results to the AI as `senderIntel`. Tests use mocked RDAP and DNS.

### Task B5: privacy settings page (2–3 days)

- `/settings/privacy` backed by a per-user `PrivacySettings` model:
  - `monitoringMode`: `OFF` or `HEADERS_ONLY`
  - `aiLevel`: `RULES_ONLY` (no external AI call) or `FINDINGS` (default)
  - `excludedLabelIds`
  - `trustedDomains`
  - `externalOnly`
  - `retentionDays`: 7, 30, or 90
- **Enforcement:**
  - **sync:** skip excluded labels, trusted domains, and internal senders **before storing anything**
  - **analysis:** `RULES_ONLY` produces a report from deterministic findings only, with no provider call
  - **cleanup:** `expiresAt` follows `retentionDays`
  - **`OFF`:** disables monitoring and offers "Disconnect and revoke Gmail access"
- Show a protection meter that explains what each choice gives up.
- Tests for every enforcement point.

### Task B6: public trust page (about 1 day)

- A public `/security` page (no login needed), in plain language, covering:
  - what is read: `gmail.metadata` by default, and the deep check only with consent
  - what is stored
  - what the AI receives
  - data locations
  - encryption
  - how to disconnect and delete
  - a subprocessor table: Vercel, Neon, Google Cloud Pub/Sub, DeepSeek, and Google (Gmail SMTP for alert emails)
  - an inline SVG data-flow diagram that works in light and dark themes
- `public/.well-known/security.txt` with a contact placeholder for the human to fill in.
- Link `/security` from the sign-in page and the footer.

### Task B7: self-hosted AI option (about 2 days, plus GPU hosting)

- `AI_PROVIDER="selfhosted"`, configured with `SELFHOSTED_BASE_URL`, `SELFHOSTED_MODEL`, and an optional `SELFHOSTED_API_KEY`.
- vLLM may not support the Responses API. Use Chat Completions with a JSON-schema `response_format`, and fall back to strict JSON parsing with the existing zod schema.
- Extend `scripts/evaluate.ts` to compare two providers on the same dataset. Report:
  - per-class accuracy
  - false-positive rate
  - invalid-JSON rate
  - mean latency
- README: vLLM setup notes for Qwen3.8-27B and Gemma 4 31B (verify current model names and licenses before writing).

### Task B8: MailShield Gmail add-on — warning panel and deep check (about 4–5 days)

> **Full build spec: `docs/ADDON_BUILD_SPEC.md`** (2026-12-03). It supersedes the bullets below where they differ: deep check is a **toggle**, off by default. ON requests the read scope through Google's consent screen; OFF revokes the add-on's grant at Google, and by default it turns off after every check. The add-on lives in a **separate Google Cloud project** so revoking it never touches website monitoring. Start with its Phase 0 prototype and STOP to report.

**Why:** two privacy weaknesses have the same fix. (1) The web deep check asks for `gmail.readonly`, a token Google lets read the whole mailbox for about an hour; only our code limits it to one email. (2) Users want warnings inside Gmail, but Gmail labels need `gmail.modify` (full read, change and send access), which was removed on 2026-11-28 and must never come back. A Gmail add-on gets per-message access that **Google** enforces, and can show warnings without any write scope.

Before writing code, read Google's current docs for HTTP add-ons (request format, the event object, how the request is signed, and the `X-Goog-Gmail-Access-Token` header) and note anything that differs from this task.

- **Runtime:** an HTTP add-on served by our Vercel app (for example `/api/addon/*`), not Apps Script, so it reuses the existing analysis code. Every request must be verified as coming from Google (signed ID token, expected audience); reject anything else.
- **Scopes (add-on manifest):** `gmail.addons.execute`, `gmail.addons.current.message.metadata`, `gmail.addons.current.message.readonly`, plus the identity scopes needed to link the user. Never `gmail.modify`, `gmail.readonly` or `https://mail.google.com/`.
- **Account linking:** match the add-on user to the MailShield account through the verified Google identity and the connected mailbox (same checks as `assertMailboxMatches`). An unlinked user sees a "Connect MailShield" card and nothing else.
- **Warning panel (replaces Gmail labels):** when the user opens an email with the add-on, the panel shows the stored MailShield report for that `gmailMessageId` (risk level, verdict, top findings, link to the full report). If no report exists yet, run the header-only analysis on the open message's headers. The panel never changes the email.
- **Deep check in the panel:** a button "Allow MailShield to check this email". Only after the click, read the open message with the per-message token, analyze in memory, discard the body, store only the report (`analysisScope = "DEEP_CHECK"`, consent time). Google limits the token to the open message and its thread; the click is MailShield's own consent step on top.
- **Website flow:** the Deep check button on the website opens that email in Gmail (`https://mail.google.com/mail/u/0/#all/<threadId>`), and the website report refreshes when the deep check finishes.
- **Remove the web deep check:** after the add-on works, delete the `gmail.readonly` OAuth flow (`lib/gmail/deep-check.ts`, `app/api/gmail/deep-check`, the callback branch, `deepCheckScopeError`), and update the consent text, README "Privacy model" and §2 of this file. Keep `.eml` upload as the fallback for users without the add-on.
- **HUMAN:** enable the Google Workspace add-ons API, create and install the test deployment (`gcloud workspace-add-ons deployments create/install`), and remove `gmail.readonly` from Data Access when the web flow is gone. A public release needs Google Workspace Marketplace publishing and review: **ASK** before starting it.
- Tests: unsigned or wrong-audience requests are refused; an unlinked or mismatched mailbox gets no data; the panel never calls a Gmail write method; the deep-check path stores no body; the website no longer requests `gmail.readonly`.

---

# Part C: analysis accuracy (current focus, started 2026-11-28)

**Why:** a real Google email scored 53%. The score was `0.75 × AI + rule points`: header-only analysis made the AI hedge around 70, nothing could subtract risk, and Gmail's own authentication result was ignored unless it failed.

**Principles (apply to every AI provider, now and later):**

- The AI never decides alone. Code extracts facts and trust signals, applies fixed rules, verifies the AI's evidence, and computes the final score.
- **Uncertainty lowers confidence, never raises risk.** An UNCERTAIN or low-confidence AI answer contributes little to the score.
- Trust signals subtract risk; risk signals add it. "Not listed" or "unknown" never lowers risk.
- Every provider gets the same scoped input, the same playbooks, and the same output schema, and passes through the same verifier and scorer.
- Measure every change on the evaluation set before trusting it.

### Task C1: header-only evaluation set and metrics (about 1 day)

- `evaluation/header-only-cases.json`: fictional but realistic header sets. Legitimate mail from major brands (Google, Microsoft, GitHub, Apple, Amazon, PayPal, banks, newsletters) and threats (look-alike domains, brand names on free mail, DMARC failures, fake replies, reply-to diversion, Gmail spam label). Each case has an expected class and an expected severity band.
- `tests/accuracy.test.ts` runs rules and scoring on every case with recorded AI stubs, including a worst-case "hedging" AI (UNCERTAIN, 70, low confidence). It fails if any verified legitimate case is not LOW or any clear threat is LOW.
- `scripts/evaluate-headers.ts` runs the live provider on the same cases (exactly the production input, prompt, and scoring through `lib/analysis/provider-core.ts`) and prints false-positive rate, threat recall, class accuracy, and score spread (`--repeat N`). It writes nothing to the database. Running it costs API credits: **ASK** first. `--reference` runs free with the recorded reference answers.

### Task C2: trusted authentication, Gmail labels, signed scoring, verified-sender gate (about 2 days)

- Trust only the **top** `Authentication-Results` header, only when its authserv-id is `mx.google.com` and the email came from Gmail (never for EML uploads). Parse DMARC, DKIM `header.d`, SPF `smtp.mailfrom`, and `header.from`.
- Compare domains by **organizational domain** (Public Suffix List, `tldts`), including the reply-to check.
- Store Gmail **system** labels (`INBOX`, `SPAM`, `IMPORTANT`, `CATEGORY_*`; never user label IDs) on Gmail rows. `SPAM` is weak context: a LOW finding when the sender passed DMARC (Gmail often misfiles wanted mail), MEDIUM only when the sender is not verified. It never decides a verdict alone.
- **Evasion hardening** (tests in `tests/accuracy.test.ts`, "evasion:"):
  - Authentication-Results is parsed into RFC 8601 result segments with comments and quoted strings removed. Attacker text that Gmail echoes, such as an envelope address `dmarc=pass@evil`, can never be read as a result. Two DMARC results are ambiguous and never a pass. Trust requires Gmail's `header.from`.
  - The From address is the last angle address outside quotes and comments: `"Google <no-reply@google.com>" <x@evil>` is `evil`.
  - `sender.from_mismatch` (HIGH): our From domain disagrees with the domain Gmail evaluated.
  - Brand names in display names are also matched after normalization: look-alike Cyrillic/Greek letters, invisible characters, math letters, spacing, digits. A disguised match is HIGH.
- **Trust signals** (stored in `AnalysisReport.trustSignals`, subtract points): `trust.verified_brand` (aligned DMARC pass from Gmail, domain on the curated brand list; −25, or −5 when a MEDIUM/HIGH risk finding exists, because real services relay content written by anyone) and `trust.aligned_authentication` (aligned DMARC pass, non-free-mail domain). DMARC pass on a free-mail domain (gmail.com, outlook.com, …) earns no trust: it only proves a real free mailbox.
- **New risk checks:** `sender.brand_name_mismatch` (a brand name in the display name, but the sender domain is not the brand's), `auth.dmarc_fail_trusted` (Gmail reports a DMARC fail).
- **Scoring `hybrid-2.0.0`:** `AI part + risk points (≤ 40) − trust points (≤ 25)`. The AI part is capped when the AI answers UNCERTAIN, LEGITIMATE, SPAM, or LOW confidence.
- **Gate:** a verified brand with no MEDIUM/HIGH risk findings, and no HIGH-confidence threat verdict from the AI, is capped at score 15 (LOW).
- Prompt `1.2.0`: a risk-score rubric, the uncertainty rule, and trust signals as input. Bump `CHECK_VERSION`.
- Migration (adds `StoredEmail.gmailLabels`, `AnalysisReport.trustSignals`): **ASK** before deploying to production.

### Task C2.5: reputation sources (about 2 days, after B4)

- Every email (free, local, private): Spamhaus DBL over DNS (free DQS key), and a local copy of the abuse.ch feeds refreshed by the daily Vercel cron.
- Risky cases only (preliminary score ≥ 25 or AI UNCERTAIN): Google Safe Browsing (domains; URLs in deep checks), VirusTotal domain report, and an optional MISP/OpenCTI connector (`MISP_URL`, `MISP_API_KEY`).
- A match adds a named HIGH finding; no match changes nothing; a timeout or failure never blocks the analysis. Never flag shared platforms (gmail.com, sharepoint.com, …). Only domains leave MailShield, never addresses or content. Check each source's terms first.

### Task C3: playbooks and indicator checklists (about 2–3 days)

- Route each email to a playbook: credential phishing, payment/BEC, brand impersonation, malware delivery, security/transactional notice, newsletter, personal.
- The AI answers a fixed checklist per playbook (`present` / `absent` / `unknown`, with an exact quote). Code computes the score from fixed weights; `unknown` adds 0.

### Task C4: verifier and consistency rules (about 1 day)

- Drop AI evidence whose quote is not found verbatim in the input, and any BODY/URL/ATTACHMENT evidence in header-only mode. Enforce consistency (for example, no LEGITIMATE classification with a HIGH score).

### Task C5: provider contract and two-model consensus (about 2 days; replaces B7's comparison part)

- One provider interface, one scoped input, one schema. Optional second provider: if both agree, raise confidence; if they disagree, return UNCERTAIN and recommend human review.

### Later (do not start without the human)

- ~~A Gmail add-on for in-Gmail deep checks.~~ Planned as Task B8 (2026-12-03), together with the in-Gmail warning panel.
- Google OAuth verification and a CASA assessment, needed before more than 100 users.
