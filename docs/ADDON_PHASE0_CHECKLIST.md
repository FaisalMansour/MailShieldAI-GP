# Gmail add-on — Phase 0 checklist

Spec: `docs/ADDON_BUILD_SPEC.md`, section 4. Fill in each result and what Google showed, then report back before the add-on goes beyond testing.

## Setup (human)

1. Create a **new** Google Cloud project for the add-on. Enable the Gmail API and the Google Workspace add-ons API.
2. OAuth consent screen: Testing mode, your test accounts as test users.
3. Apply the migration (after approval): `npx prisma migrate deploy` (adds `User.addonAutoRevoke`).
4. Deploy the app, then generate and create the deployment:
   - `npx tsx scripts/addon-deployment.ts https://YOUR_HOST > addon/deployment.local.json`
   - `gcloud workspace-add-ons deployments create mailshield --deployment-file=addon/deployment.local.json --project=ADDON_PROJECT`
   - `gcloud workspace-add-ons deployments install mailshield --project=ADDON_PROJECT`
5. From `gcloud workspace-add-ons get-authorization --project=ADDON_PROJECT`, set on Vercel: `ADDON_SERVICE_ACCOUNT` (service account email) and `ADDON_OAUTH_CLIENT_ID` (OAuth client ID). Set `ADDON_ENDPOINT_URL=https://YOUR_HOST/api/addon` exactly. For check 5 only, also set `ADDON_PHASE0_PROBE=1`, and remove it afterwards.

## Checks

| #   | Check                         | How                                                                                                                                                                                                                                              | Result |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| 1   | Install asks for headers only | Install, open Gmail, open an email. Record every scope on Google's install/consent screen. Is `current.message.readonly` listed? Pre-ticked? Can it be unticked?                                                                                 |        |
| 2   | Ask on click                  | With read access not granted, press **Turn on deep check**. Does Google's consent screen appear for read access only? After approval, does the panel say "Deep check is on"?                                                                     |        |
| 3   | Revoke works                  | Press **Turn off deep check**. Does the panel say "Read access removed at Google"? Does the add-on disappear from myaccount.google.com/connections? Does the next panel open ask for consent again? Does **Check this email** fail or ask again? |        |
| 4   | Revoke is isolated            | After 3: on the website, is the connection still `CONNECTED`, does **Sync now** succeed, and does a new email arrive through Pub/Sub push? **Must be PASS.**                                                                                     |        |
| 5   | Per-message limit             | With deep check ON and `ADDON_PHASE0_PROBE=1`, enter the hex ID of a **different** message in the probe. Expected: HTTP 401, 403 or 404.                                                                                                         |        |

## Also confirm (spec assumptions the docs did not settle)

- The signed request token's audience is exactly `ADDON_ENDPOINT_URL` (otherwise every request gets 401).
- The event's `gmail.messageId` format: hex, or `msg-f:<decimal>` (both are handled; the panel's report lookup depends on it).
- Panel cards render with the response shapes used (`action.navigations.pushCard` on open, `renderActions…updateCard` on clicks).
- The logo (`/addon-logo.png`, 128×128 PNG) displays in the Gmail side bar.
- **Open in Gmail to deep check** on the website opens the right account and conversation.
