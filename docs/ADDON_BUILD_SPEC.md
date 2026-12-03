# MailShield Gmail Add-on — Build Spec for a Coding Agent

Task B8 in `docs/BUILD_PLAN.md`. Written 2026-12-03.

**Before anything else, read:**

1. `AGENTS.md`: this Next.js version has breaking changes. Read the relevant guide in `node_modules/next/dist/docs/` before writing route handlers or pages.
2. `docs/BUILD_PLAN.md`, sections 2 (privacy invariants) and 4 (working rules). They apply here in full.
3. Google's current docs for HTTP add-ons. This spec was written from them, but parts were not tested. Where the docs differ from this spec, follow the docs and **report the difference**.
   - HTTP add-ons: https://developers.google.com/workspace/add-ons/guides/alternate-runtimes
   - Scopes: https://developers.google.com/workspace/add-ons/concepts/workspace-scopes
   - Gmail message UI: https://developers.google.com/workspace/add-ons/gmail/extending-message-ui
   - Event objects: https://developers.google.com/workspace/add-ons/concepts/event-objects

Work in the phases below, **in order**. Stop at every **STOP**, **ASK** and **HUMAN** step and report to the human.

---

## 1. Goal

A MailShield add-on in the Gmail side panel with two jobs:

1. **Warning panel:** when the user opens an email, show its MailShield verdict. This replaces Gmail labels, which would need `gmail.modify`.
2. **Deep check toggle:** full-content reading of the **open** email only, switched on and off by the user, with Google enforcing both states.

Why: the website's current deep check asks for `gmail.readonly`, a token Google lets read the **whole mailbox** for about an hour. Only our code limits it to one email. The add-on's per-message permission is limited by Google itself to the open email and its thread.

## 2. Rules (never break these)

1. **Scopes allowed in the add-on:** `gmail.addons.execute`, `gmail.addons.current.message.metadata`, `gmail.addons.current.message.readonly`, and the identity scopes needed to link the user (`openid`, `email` or what the docs require). **Never** `gmail.modify`, `gmail.readonly`, `gmail.labels`, `gmail.send`, `gmail.compose` or `https://mail.google.com/`.
2. **No Gmail write calls**, ever. No labels, archive, trash, mark-read, send or drafts. The existing test "no code calls a Gmail write method" must keep passing and must cover the new code.
3. **The panel never reads bodies.** The warning panel uses the stored report (looked up by `gmailMessageId`) or a header-only analysis. Only the deep-check action, after a user click, may fetch full content.
4. **Read exactly one message.** The read scope also covers the open thread. Fetch only the open message by its ID (`messages.get`). Never call `threads.get`, `messages.list`, history or any list method with add-on tokens.
5. **Never store or log** email bodies, links, attachment names, subjects or tokens. A deep check stores only the report (`analysisScope = "DEEP_CHECK"`, `deepCheckConsentAt`), as the website deep check does today.
6. **Never persist add-on tokens.** Use the event's tokens for the current request only.
7. **Separate Google Cloud project.** The add-on must live in its own Google Cloud project, so its Google grant is separate from the website's. Revoking the add-on (Section 6) must never touch the website's header-only monitoring grant. Invariant 5 in `BUILD_PLAN.md` (never revoke the website token) still holds.
8. **Verify every request.** Each request to the add-on endpoint must carry Google's signed ID token for the add-on, with the expected audience and issuer. Reject everything else with no data in the response.
9. **Reuse, don't fork, the analysis.** Use `analyzeStoredEmail` (`lib/analysis/analyze.ts`), including the verifier (`lib/analysis/verify.ts`) and the scoring. Respect AI consent and daily limits (`analysisPolicyError`).
10. **The toggle shows Google's state, not ours.** Whether deep check is ON is read from the event's `authorizedScopes`, never from a database flag, so the UI can never claim read access is off while Google still allows it.

## 3. Architecture

- **Runtime:** an HTTP add-on served by the existing Next.js app on Vercel, under `app/api/addon/` (for example `app/api/addon/route.ts`, plus a route per action if that is cleaner). Not Apps Script.
- **Request in:** Google POSTs an event to our endpoint. Per the docs it includes `authorizationEventObject` (user OAuth token, authorized scopes, user ID token), `gmail.messageId`, `gmail.accessToken` (the per-message token) and `gmail.threadId`. Verify the exact field names in the docs.
- **Gmail calls:** OAuth token in `Authorization: Bearer …`, per-message token in `X-Goog-Gmail-Access-Token`.
- **Response out:** card JSON (render actions). Keep cards plain: text, a few buttons, one link to the website report.
- **Code layout (suggested):**
  - `lib/addon/verify-request.ts`: Google signature and audience checks.
  - `lib/addon/link.ts`: maps the add-on user to a MailShield user and Gmail connection.
  - `lib/addon/cards.ts`: builds card JSON. No business logic.
  - `lib/addon/actions.ts`: panel open, toggle on, toggle off, run deep check.
  - Keep `server-only` imports as in the rest of `lib/`.

## 4. Phase 0: prototype and prove it (STOP after this phase)

Build the smallest add-on that can answer these questions, test it on the human's test account, and **report the results before Phase 1**. Do not build the rest until the human has seen them.

1. **Install asks for headers only.** Can the install consent cover only `gmail.addons.execute` and `…current.message.metadata`, with `…current.message.readonly` listed in the manifest but not granted yet? Record exactly what Google's install screen shows.
2. **Ask on click.** When the user turns the toggle ON, does returning a "requesting Google scopes" response for `…current.message.readonly` show Google's consent screen, and after approval does Google repeat the action, with the scope now in `authorizedScopes`?
3. **Revoke works.** Does calling `https://oauth2.googleapis.com/revoke` with the event's user OAuth token remove the add-on's grant? After revoking, does a read of the open message fail, and does the next panel open ask for consent again?
4. **Revoke is isolated.** After step 3, does the **website's** header-only monitoring still work: Pub/Sub push arrives, Sync now succeeds, and the connection is still `CONNECTED`? This must be yes. If it is not, stop and report.
5. **Per-message limit.** With read access ON, confirm a `messages.get` for a **different** message ID (one not open) fails with the per-message token.

Report each result as PASS or FAIL with what Google showed. If 2 or 3 fail, propose an alternative (for example: read scope granted at install, OFF handled only in our code) and **ASK** before continuing.

## 5. Phase 1: endpoint, request verification, account linking

- `lib/addon/verify-request.ts`: verify the signed ID token (issuer, audience equal to our endpoint URL, and the expected service account per the docs), with tests for unsigned, expired, wrong-audience and wrong-issuer requests.
- `lib/addon/link.ts`: read the user's verified email from the event's ID token. Find the MailShield user whose Gmail connection has `mailboxEmail` equal to it and status `CONNECTED`. Use `assertMailboxMatches` (`lib/authorization.ts`).
  - No match: return a "Connect MailShield" card with a link to the website and **no email data**.
  - A legacy broad connection (paused, `monitoringError = "LEGACY_GMAIL_SCOPE"`): show the website's reconnect message, no data.

## 6. Phase 2: warning panel (replaces labels)

When the panel opens on an email:

1. Find the `StoredEmail` with that `gmailMessageId` for the linked user, and its latest report.
2. **Report exists:** show the risk level as a word (Low, Medium, High, or "Inconclusive" when `isInconclusiveHeaderCheck` says so; see `lib/analysis/inconclusive.ts`), the verdict, up to three finding explanations, the analysis scope ("Headers only" or "Deep check"), and a link to the full report on the website.
3. **No report yet:** show "Not checked yet" and an **Analyze headers** button. On click, run the header-only analysis on the open message's headers (per-message token, metadata format) through the existing import and analysis path, respecting consent and daily limits.
4. The panel never changes the email and never fetches its body.

Never show color alone: every risk level is also written in words.

## 7. Phase 3: deep-check toggle and deep check

**Toggle states** (read from `authorizedScopes`, rule 10):

- **OFF** (default; read scope not granted): the panel shows "Deep check is off. MailShield can only see this email's headers." and a **Turn on deep check** button.
- **Turn ON:** return the "requesting Google scopes" response for `gmail.addons.current.message.readonly`. Google shows its consent screen. If the user refuses, stay OFF and say so.
- **ON:** the panel shows "Deep check is on for emails you open in this panel." with two buttons, **Check this email** and **Turn off deep check**.
- **Check this email:** read only the open message (`messages.get`, its ID, full format), then call `analyzeStoredEmail` with the `deepCheck` option, consent time = now. Discard the body. Show the new verdict and the report link.
- **Turn OFF:** revoke with the event's user OAuth token (`https://oauth2.googleapis.com/revoke`). Tell the user: "Read access removed at Google. Gmail will ask for header access again the next time you open MailShield." If the revoke fails, say so plainly and point the user to their Google Account's third-party connections page. Never claim OFF on failure.
- **"Turn off after each check"** option (user setting, **default on**): after every deep check, revoke automatically, as Turn OFF does. Every deep check then needs a fresh Google consent.
  - Storing this setting needs a new boolean on `User` (for example `addonAutoRevoke Boolean @default(true)`). That is a migration: run `npx prisma migrate status`, show the result, and **ASK** before applying it to production.

## 8. Phase 4: website integration

- On a Gmail email's page (`app/emails/[id]/page.tsx`), replace the current deep-check form with **Open in Gmail to deep check**, linking to the email in Gmail by `gmailThreadId`. Check the correct URL form in Gmail's current behavior (for example `https://mail.google.com/mail/?authuser=<mailbox>#all/<threadId>`), so the right account opens when several are signed in.
- Explain in one short paragraph how the toggle works and that Google limits access to the open email.
- When a deep check finishes, the website report shows it on the next load. A simple refresh or short polling is enough; no websockets.
- Keep `.eml` upload as the fallback for users without the add-on, and say so on the page.

## 9. Phase 5: remove the website's full-read flow (ASK first)

Only after Phases 1–4 work on the test account, and after the human confirms:

- Delete the `gmail.readonly` web flow: `lib/gmail/deep-check.ts`, `app/api/gmail/deep-check/`, the deep-check branch in `app/api/gmail/callback/route.ts`, `beginDeepCheckOAuth`, and `deepCheckScopeError` with its tests (replace them with tests proving the website never requests `gmail.readonly`).
- Update the README "Privacy model", `BUILD_PLAN.md` section 2, `CHANGELOG.md`, and the consent text on the email page.
- **HUMAN:** remove `gmail.readonly` from the website project's Data Access in Google Cloud.

## 10. Tests (add to `tests/`, new file `tests/addon.test.ts`)

- Unsigned, expired, wrong-audience and wrong-issuer requests are refused with no data.
- An unlinked user, a mismatched mailbox and a legacy connection get no email data.
- The panel action never calls `messages.get` with `format: "full"` and never calls a thread, list or history method.
- The deep-check action fetches exactly one message, by the open message ID, and stores no body, links or attachment names.
- The toggle state comes from `authorizedScopes` only.
- Turn OFF and auto-revoke call the revoke endpoint with the event token, and a failed revoke is reported as a failure.
- The scopes in the add-on manifest or deployment file are exactly the allowed list (rule 1).
- The existing "no Gmail write method" test covers `lib/addon/` and `app/api/addon/`.
- After Phase 5: no code requests `gmail.readonly`.

Mock Google in tests; never call real Google endpoints from `npm test`.

## 11. HUMAN steps (the agent explains, the human does)

1. Create a **new** Google Cloud project for the add-on (rule 7). Enable the Gmail API and the Google Workspace add-ons API in it.
2. Configure its OAuth consent screen in Testing mode with the human's test accounts.
3. Create the HTTP deployment from the agent's deployment file (`gcloud workspace-add-ons deployments create …`), then install it for testing (`gcloud workspace-add-ons deployments install …`).
4. Give the agent the values it needs as environment variables (for example the expected audience and service account). Never paste secrets into chat or commit them.
5. A public release (Google Workspace Marketplace publishing and review) is a separate decision: **ASK** before starting it.

## 12. Done when

- Phase 0 results reported and approved.
- On the test account: the panel shows verdicts for monitored emails; the toggle turns read access on through Google's consent screen and off through a real revoke; with auto-revoke on, each deep check asks Google again; the website's monitoring still works after every revoke.
- All checks from `BUILD_PLAN.md` section 4 pass: `npm run typecheck`, `npm run lint`, `npm test`, and `npx prettier --check` on changed files.
- `CHANGELOG.md` has an Unreleased entry; README documents the add-on and its permissions.
- Nothing committed or pushed without the human's request; no migration applied to production without **ASK**.

## 13. Report back with

- Phase 0 results (PASS or FAIL per check, with what Google showed).
- Every place Google's docs differed from this spec.
- Anything you could not test, stated plainly.
