/**
 * Removes Gmail message content stored by builds older than header-only mode.
 *
 *   npx tsx scripts/purge-legacy-bodies.ts            # dry run: counts only
 *   npx tsx scripts/purge-legacy-bodies.ts --confirm  # blank bodies and links,
 *                                                     # delete attachment rows
 *
 * Affects only StoredEmail rows with source = GMAIL and contentScope = FULL.
 * EML uploads and analysis reports are not changed. Prints counts, never
 * email content.
 */
import { config } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import {
  LEGACY_BODY_WHERE,
  purgedBodyData,
  purgeMode,
} from "../lib/privacy/purge";

config({ path: ".env.local" });
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

function databaseHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

async function counts() {
  const [emails, attachments, withBody] = await Promise.all([
    prisma.storedEmail.count({ where: LEGACY_BODY_WHERE }),
    prisma.emailAttachment.count({
      where: { storedEmail: LEGACY_BODY_WHERE },
    }),
    prisma.storedEmail.count({
      where: { ...LEGACY_BODY_WHERE, NOT: { plainTextBody: "" } },
    }),
  ]);
  return { emails, attachments, withBody };
}

async function main() {
  const mode = purgeMode(process.argv.slice(2));
  console.log(`Database host: ${databaseHost(connectionString!)}`);
  const before = await counts();
  console.log(
    `Legacy Gmail rows (source=GMAIL, contentScope=FULL): ${before.emails}`,
  );
  console.log(`  with a non-empty stored body: ${before.withBody}`);
  console.log(`  attachment metadata rows: ${before.attachments}`);
  if (mode === "DRY_RUN") {
    console.log("Dry run: nothing changed. Re-run with --confirm to purge.");
    return;
  }
  const [attachments, emails] = await prisma.$transaction([
    prisma.emailAttachment.deleteMany({
      where: { storedEmail: LEGACY_BODY_WHERE },
    }),
    prisma.storedEmail.updateMany({
      where: LEGACY_BODY_WHERE,
      data: purgedBodyData(),
    }),
  ]);
  console.log(
    `Purged ${emails.count} rows and deleted ${attachments.count} attachment rows.`,
  );
  const after = await counts();
  console.log(`Remaining legacy Gmail rows: ${after.emails}`);
}

main()
  .catch((error) => {
    console.error(
      "Purge failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
