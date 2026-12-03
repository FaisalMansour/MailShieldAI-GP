# Changelog

All notable changes to MailShield. Entries are grouped by release date (newest first); the project has no version tags yet. Categories follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

Analysis versions: checks `checks-1.4.0`, prompt `email-security-1.2.0`, scoring `hybrid-2.1.0`.

### Added

- **Gmail add-on, Phases 1–4 (Task B8, not yet deployed).** An HTTP add-on at `POST /api/addon` (`lib/addon/`), in its own Google Cloud project:
  - Warning panel in Gmail with the stored report's risk in words, verdict, top findings, analysis scope and a report link, plus **Analyze headers** for emails without a report (headers only).
  - Deep-check toggle. ON first shows MailShield's own **Permission needed** card explaining the request, then **Give permission** asks Google for `gmail.addons.current.message.readonly`; OFF first shows which boxes to tick (or leave unticked) on Google's screen, then revokes the add-on's grant at Google and immediately asks for header access again on the same email, without looping if the deep-check box is ticked again; a missing basic permission is named on a card instead of re-requested. Deep check stays on until turned off, so Google is asked again only when it is switched on or off, never per email (the earlier **Turn off after each check** option removed header access after every check and was dropped). The toggle state comes only from the scopes Google reports.
  - Every request is verified as Google-signed (audience, issuer, service account). The user is linked by the verified email in the user ID token, which must match a connected mailbox.
  - `User.addonAutoRevoke` (migration `20261203120000_addon_auto_revoke`, applied; no longer used) and `User.addonRevokedAt` (migration `20261203150000_addon_revoked_at`).
  - Panel styled like the website: its indigo, violet and risk colors, lucide icons rendered to `public/addon/icons/` by `scripts/addon-icons.ts`, filled buttons and a deep-check switch. Text keeps left-to-right marks so punctuation stays in place when Gmail is in a right-to-left language.
  - Deployment template `addon/deployment.template.json` and `scripts/addon-deployment.ts`; tests in `tests/addon.test.ts`.
- On a Gmail email's page, the deep-check form is replaced by **Open in Gmail to deep check**, with `.eml` upload named as the fallback. The website's `gmail.readonly` deep-check route still exists until Phase 5.

- **AI answer verifier** (`lib/analysis/verify.ts`, Task C4). Every provider's answer is checked against the input it received before scoring, in the app and in both evaluation scripts:
  - Evidence whose quoted text is not in the input is dropped. Quotes may be condensed (`freemail=true, verifiedBrand=null`) or join real fragments with `;` or `,`, but every piece must be real.
  - In header-only mode, BODY, URL and attachment evidence is always dropped.
  - A self-contradictory answer (LEGITIMATE with a score of 40 or more, or PHISHING, SCAM, IMPERSONATION or MALWARE with a score under 20) becomes UNCERTAIN with LOW confidence.
  - A confident threat verdict with no verified quote and no MEDIUM/HIGH rule finding drops to LOW confidence, so it counts as unbacked.
  - The AI's severity label is set from its own score. Each change is listed in the report's limitations.

- New rule `sender.brand_in_subject`. It fires when the subject names a known brand together with a transactional word (receipt, invoice, payment, account, password…) and the sender domain does not belong to that brand. It is MEDIUM from a free mailbox or when the brand name is disguised (`PayPaI`), and LOW from other domains. It is skipped when the display name already claims the same brand and when the sender is itself a verified brand.
- A header-only report that scores LOW but has a MEDIUM or HIGH rule finding is now labeled **Inconclusive** in the email list and on the report page, with a prompt to run a deep check. The stored score, severity and notification rules are unchanged.

### Fixed

- "Click on this url to get free iphone 18" from a personal Gmail account scored 39 (LOW) with no rule finding, and the add-on panel called it "Looks safe" although the AI verdict was a scam. New rule `content.prize_or_click_lure` (MEDIUM): free-prize and giveaway bait anywhere, "click this link" in the subject only. The panel now says **Suspicious** whenever the AI verdict is a threat, **Probably fine** for a LOW score of 25 or more, **No warning signs** after a header-only check, and **Looks safe** only after a full read with a low score. A threat case for it is in the header-only set.
- "PayPal receipt" sent from a personal Gmail account scored 14 (LOW) in header-only mode with no rule finding, and was shown as low risk even though the body had not been read.

## 2026-11-29 — Accurate header-only analysis, no Gmail write access

Commit `1da939c`. Analysis versions: checks `checks-1.2.0`, prompt `email-security-1.2.0`, scoring `hybrid-2.0.0`.

### Fixed

- A genuine Google security alert scored 53% (MEDIUM). The old score multiplied a hedging AI answer (about 70) by 0.75 and ignored Gmail's own authentication result. The same email now scores 0 (LOW).
- Look-alike detection flagged real brand domains (`accounts.google.com`, `paypal.com`) as HIGH in deep checks and EML uploads.
- In header-only mode, link host names could reach the AI provider through a side field. The rules and the provider input now enforce the header-only scope themselves.
- Reconnecting Gmail merged old and new scopes, and disconnecting did not clear them, so a connection could stay flagged as broad.

### Security

- Removed `gmail.modify` and every Gmail write call. MailShield no longer applies labels in Gmail. Monitoring uses `gmail.metadata` only; a deep check uses a one-time `gmail.readonly` grant for one message.
- Authentication-Results is parsed into RFC 8601 result segments with comments and quoted text removed. An attacker could previously pick the envelope address `dmarc=pass@…`, which Gmail echoes before the real `dmarc=fail`, and earn verified-brand trust.
- The From address is the last angle address outside quotes and comments, so `"Google <no-reply@accounts.google.com>" <x@evil.example>` is read as `evil.example`.
- Two DMARC results in one header are treated as ambiguous and never count as a pass. Trust requires Gmail's `header.from`.
- Brand names in display names are matched after normalization: look-alike Cyrillic and Greek letters, invisible characters, math letters, spaced letters, and digits (`G00gle`, `PayPaI`). A disguised match is HIGH.

### Added

- **Scoring `hybrid-2.0.0`:** AI part + rule risk points (≤ 40) − verified trust points (≤ 25).
  - An AI answer counts in full only when backed by a MEDIUM/HIGH finding or a confident threat verdict; otherwise it adds at most 22. Uncertainty never raises risk.
  - A verified brand with no risk finding is capped at 15 (LOW), unless the AI gives a HIGH-confidence threat verdict.
- **Trust signals** (stored in `AnalysisReport.trustSignals`), taken only from Gmail's own `Authentication-Results` (`mx.google.com`) on Gmail mail, never from EML uploads:
  - `trust.verified_brand` (−25): DMARC pass for a curated brand's real domain. It shrinks to −5 when a risk finding exists, because real services (Drive shares, PayPal invoices, DocuSign) deliver content written by anyone.
  - `trust.aligned_authentication` (−5): DMARC pass for another non-free-mail domain, only when no risk finding exists.
  - DMARC pass on gmail.com, outlook.com and other free-mail domains earns nothing.
- **Sender checks:** brand name on a free-mail or foreign domain (`sender.brand_name_mismatch`), look-alike domains (`sender.lookalike_domain`), brand names inside other domains (`sender.brand_in_domain`), brand DMARC failures (`sender.brand_dmarc_fail`), and a From domain that disagrees with the domain Gmail evaluated (`sender.from_mismatch`).
- **Gmail Spam label** as weak context (`gmail.spam_label`): LOW when the sender passed DMARC, because Gmail often misfiles wanted mail; MEDIUM only for an unverified sender. It never decides a verdict alone.
- Domains are compared by organizational domain using the Public Suffix List (`tldts` 7.5.2).
- A shared provider core (`lib/analysis/provider-core.ts`), so every AI provider receives the same scoped input, prompt and schema.
- **Header-only accuracy set** (`evaluation/header-only-cases.json`): 24 synthetic cases, 14 legitimate and 10 threats.
  - `tests/accuracy.test.ts` runs the set and the evasion cases on every `npm test`.
  - `scripts/evaluate-headers.ts` runs the live model, prints metrics and writes nothing to the database.
- **Legacy connections:** connections with old broad scopes pause monitoring and show a "Revoke and reconnect" banner (`POST /api/gmail/reconnect`).
- `scripts/purge-legacy-bodies.ts` removes email bodies stored by older versions. Dry run by default; `--confirm` deletes.

### Changed

- The prompt has a risk-score rubric and an uncertainty rule, and uses MailShield's verified facts as input.
- The email page shows "Rule contribution (risk − trust)" and a "Verified trust signals" section.

### Removed

- MailShield labels in Gmail, the `gmail.modify` upgrade route (`/api/gmail/upgrade`) and `lib/gmail/labels.ts`.

### Database

- Migration `20261128180000_trust_signals_gmail_labels` adds `StoredEmail.gmailLabels` and `AnalysisReport.trustSignals` (JSONB, default `[]`). It was applied to production before the push.

### Measured

- Live run with `deepseek-flash`, 24 cases × 3 passes:
  - **Accuracy:** 0 false positives and 0 invalid answers; 9 of 10 threats caught.
  - **Stability:** scores varied by at most 10 points across passes.
  - **Cost:** about $0.002 per email; 5.9 s mean latency.
- The one miss, a Drive share abuse case, led to the reduced brand credit described above. With the same AI answer it now scores MEDIUM.
- The cases are synthetic, so these numbers are a design check, not a field accuracy figure.

## 2026-11-28 — Header-only Gmail access with consent-based deep checks

Commit `278b01f`.

### Security

- Gmail connects with `gmail.metadata` only. Sync and monitoring fetch headers and never store bodies, links or attachment names; Gmail rows are marked `contentScope = HEADERS_ONLY`.

### Added

- **Per-email deep check:**
  - **Consent and access:** the user agrees explicitly, then a one-time `gmail.readonly` token (online access, no refresh token) reads exactly one message.
  - **Data handling:** the body is analyzed in memory and discarded. Only the report is kept (`analysisScope = DEEP_CHECK`, `deepCheckConsentAt`).
- Header checks for fake replies and Message-ID domain mismatch.
- Migration `header_only_deep_check`, privacy tests and a privacy section in the README.

### Operations

- Production data was reset (backup branch kept in Neon).

## 2026-11-27 — Live Gmail monitoring

Commit `4ebe463`.

### Added

- Gmail watch with an authenticated Pub/Sub push endpoint and history-based sync.
- Monitoring maintenance and recovery cron, diagnostics, and cleanup on disconnect.
- Optional `gmail.modify` upgrade for MailShield labels. Removed on 2026-11-29.
- Phase 4 migration and tests.

## 2026-09-29 — Provider hardening

Commits `042d246`, `ffe88ed`.

### Fixed

- More robust parsing of DeepSeek structured responses.
- Declared the `server-only` runtime boundary dependency.

## 2026-09-28 — Production platform

Commits `dfb9ed9`, `9d0f643`, `cd22173`, `dc15cb0`, `d24daac`.

### Added

- The production MailShield platform: Next.js App Router, Auth.js database sessions, Prisma with Neon Postgres, deployed on Vercel.
- Gmail sync, EML upload, rule checks, AI reports (OpenAI or DeepSeek, structured output) and user corrections.

### Fixed

- AI report generation; email analysis now runs automatically.

## 2026-09-25 — Initial site

Commit `9a8368b`.

### Added

- First site source.
