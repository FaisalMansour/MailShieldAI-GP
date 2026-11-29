/**
 * Shared rules for purging Gmail content that older (pre header-only) builds
 * stored. Kept free of database imports so tests can check them directly.
 */

/** Gmail rows that still hold full content from an older build. */
export const LEGACY_BODY_WHERE = {
  source: "GMAIL" as const,
  contentScope: "FULL",
};

/** Field values that remove stored body content and links from a row. */
export function purgedBodyData() {
  return {
    plainTextBody: "",
    extractedLinks: [] as string[],
    contentTruncated: false,
    contentScope: "HEADERS_ONLY",
  };
}

/** Only an explicit --confirm flag changes data; anything else is a dry run. */
export function purgeMode(argv: readonly string[]) {
  return argv.includes("--confirm") ? "CONFIRM" : "DRY_RUN";
}
