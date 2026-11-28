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
5. **Do not revoke** the deep-check token via `oauth2.googleapis.com/revoke`. Google's revoke can remove the app's entire grant for the user, which would also kill header-only monitoring. The token is never persisted and expires on its own.
6. A token that includes `gmail.metadata` cannot fetch `format: "full"` (Google rejects it). Keep the deep-check token separate (`deepCheckScopeError` in `lib/gmail/scopes.ts`).

## 3. Current state (as of 2026-11-28)

- `main` on GitHub is at commit `4ebe463` (Gmail Pub/Sub monitoring + labels). It is deployed to Vercel production.
- Production Neon database has all migrations up to `20260930200000_phase4_gmail_monitoring` applied.
- **Implemented but NOT committed** in the working tree (do not discard these):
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

1. **Warning labels:** keep the optional `gmail.modify` upgrade (adds "MailShield - Medium/High Risk" labels in Gmail but grants broad permissions), or remove it for a strict header-only story. Current default: keep as opt-in.
2. Confirm that `DATABASE_URL` in `.env.local` (`ep-crimson-art-…`, eu-central-1) is the same Neon endpoint as Vercel production.

---

# Part A: get the current build live

### Task A1 (HUMAN, console setup; the agent must not do this)
The human does these steps; the agent may only explain them if asked.

1. **Google Cloud → Google Auth Platform → Data Access:** add the scopes `gmail.metadata`, `gmail.readonly`, and `gmail.modify`. Keep the app in **Testing** and add test users.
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

| # | Action | Expected |
|---|---|---|
| 1 | Disconnect Gmail, then Connect Gmail | The consent screen says "View your email message metadata … but not the email body" |
| 2 | Enable AI consent, then click **Enable monitoring** | Monitoring is enabled and a watch expiry date is shown |
| 3 | Send yourself an email with the subject `RE: urgent invoice` | It appears within about 1 minute without pressing Sync. The body area says "Header-only mode" |
| 4 | Open the report | "Content analyzed: Headers only", and the `header.fake_reply` finding is present |
| 5 | Tick the agreement, then click **Allow and run deep check** | A separate Google prompt appears, then "Deep check complete", and the report shows "Deep check". The body is still not shown |
| 6 | Start a deep check, then press Cancel at Google | "You did not allow one-time read access…" |
| 7 | Open the diagnostics page | The push notification and the sync run are listed |
| 8 | Neon SQL: `select "contentScope", length("plainTextBody") from "StoredEmail" order by "importedAt" desc limit 5;` | `HEADERS_ONLY`, `0` |
| 9 | After 15 minutes, check the scheduler history | The maintenance call returned HTTP 200 |

If anything fails, debug that failure before starting Part B.

---

# Part B: build the roadmap (in order)

### Task B1: strict header-only enforcement (about ½ day)
- If a `GmailConnection.grantedScopes` contains `gmail.readonly` (a legacy connection):
  - pause automatic monitoring for it,
  - show a workspace banner: "Your Gmail connection uses an older, broader permission. Reconnect to switch to header-only access.", with a Reconnect button.
- Keep `gmail.modify` allowed (per open decision 1), and show its warning text next to the label status.
- Add `scripts/purge-legacy-bodies.ts`:
  - The default is a dry run that prints counts only.
  - With `--confirm`, it blanks `plainTextBody` and `extractedLinks` and deletes `EmailAttachment` rows, for `StoredEmail` rows where `source = GMAIL` and `contentScope = 'FULL'`.
- Tests for the scope gate.

### Task B2: user-visible access log (1–2 days)
- **Prisma model `AccessEvent`:**
  - `id`, `userId`
  - `action` enum: `GMAIL_HEADERS_FETCHED`, `DEEP_CHECK_CONSENTED`, `DEEP_CHECK_MESSAGE_READ`, `AI_ANALYSIS_SENT`, `GMAIL_LABEL_CHANGED`, `MONITORING_ENABLED`, `MONITORING_DISABLED`, `GMAIL_CONNECTED`, `GMAIL_DISCONNECTED`, `DATA_DELETED`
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
  - every label change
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
  - a subprocessor table: Vercel, Neon, Google Cloud Pub/Sub, DeepSeek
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

### Later (do not start without the human)
- A Gmail add-on using `gmail.addons.current.message.readonly` for in-Gmail deep checks.
- Google OAuth verification and a CASA assessment, needed before more than 100 users.
