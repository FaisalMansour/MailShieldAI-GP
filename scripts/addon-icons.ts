/**
 * Renders the Gmail add-on's icons (public/addon/icons/*.png) from the same
 * lucide icon set and colors as the website. Gmail cards only show icons
 * from image URLs, so they are committed as PNGs. Rerun after changing:
 *   npx tsx scripts/addon-icons.ts
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as lucide from "lucide-react";
import sharp from "sharp";

// Website tokens (app/globals.css).
const PRIMARY = "#4f46e5";
const VIOLET = "#7c3aed";
const SUCCESS = "#059669";
const WARNING = "#d97706";
const DANGER = "#dc2626";
const MUTED = "#64748b";

const ICONS: Record<string, [keyof typeof lucide, string]> = {
  "risk-low": ["ShieldCheck", SUCCESS],
  "risk-medium": ["ShieldAlert", WARNING],
  "risk-high": ["ShieldX", DANGER],
  "risk-inconclusive": ["ShieldQuestion", WARNING],
  "risk-none": ["ScanSearch", MUTED],
  verdict: ["ListChecks", PRIMARY],
  scope: ["Mail", PRIMARY],
  finding: ["TriangleAlert", WARNING],
  "deep-off": ["Lock", PRIMARY],
  "deep-on": ["LockOpen", VIOLET],
  auto: ["Clock", PRIMARY],
  info: ["Info", PRIMARY],
  done: ["CircleCheck", SUCCESS],
  problem: ["CircleX", DANGER],
  permission: ["KeyRound", PRIMARY],
  tick: ["SquareCheck", SUCCESS],
  untick: ["Square", DANGER],
  warning: ["TriangleAlert", DANGER],
  report: ["FileText", PRIMARY],
  link: ["Link2", PRIMARY],
};

async function main() {
  const out = join(process.cwd(), "public", "addon", "icons");
  await mkdir(out, { recursive: true });
  for (const [name, [component, color]] of Object.entries(ICONS)) {
    const Icon = lucide[component] as lucide.LucideIcon;
    const svg = renderToStaticMarkup(
      createElement(Icon, { size: 96, color, strokeWidth: 2 }),
    );
    await sharp(Buffer.from(svg))
      .png()
      .toFile(join(out, `${name}.png`));
  }
  console.log(`${Object.keys(ICONS).length} icons written to ${out}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
