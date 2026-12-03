/**
 * Prints the Gmail add-on deployment file with real URLs filled in.
 *
 *   npx tsx scripts/addon-deployment.ts https://your-app.example > addon/deployment.local.json
 *   gcloud workspace-add-ons deployments create mailshield --deployment-file=addon/deployment.local.json
 *
 * The endpoint is <APP_URL>/api/addon; set ADDON_ENDPOINT_URL to exactly the
 * same value, because it is also the audience of Google's signed ID token.
 */
import { readFileSync } from "node:fs";

const appUrl = process.argv[2] || process.env.APP_URL;
if (!appUrl || !/^https:\/\//.test(appUrl)) {
  console.error(
    "Usage: tsx scripts/addon-deployment.ts https://your-app.example",
  );
  process.exit(1);
}
const origin = new URL(appUrl).origin;
const template = readFileSync("addon/deployment.template.json", "utf8");
const output = template
  .replaceAll("{{ADDON_ENDPOINT_URL}}", `${origin}/api/addon`)
  .replaceAll("{{APP_URL}}", origin);
JSON.parse(output);
process.stdout.write(output);
