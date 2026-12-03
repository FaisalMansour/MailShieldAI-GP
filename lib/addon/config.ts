/**
 * Add-on settings. All values come from the add-on's own Google Cloud project
 * (rule 7), never from the website's project.
 */
export function addonConfig(env: NodeJS.ProcessEnv = process.env) {
  const endpoint = env.ADDON_ENDPOINT_URL || "";
  const serviceAccount = env.ADDON_SERVICE_ACCOUNT || "";
  const clientId = env.ADDON_OAUTH_CLIENT_ID || "";
  const appUrl = env.APP_URL ? new URL(env.APP_URL).origin : "";
  return {
    configured: Boolean(endpoint && serviceAccount && clientId && appUrl),
    /** The deployment's HTTP endpoint: token audience and every action URL. */
    endpoint,
    serviceAccount,
    clientId,
    appUrl,
    /** Phase 0 only: the per-message-limit probe. Off unless set to "1". */
    probeEnabled: env.ADDON_PHASE0_PROBE === "1",
  };
}
export type AddonConfig = ReturnType<typeof addonConfig>;
