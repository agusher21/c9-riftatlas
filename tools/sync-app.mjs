// Sync the deployable app folder with the canonical sources.
// Copies src/analytics.mjs (single source of truth) into app/ so the static
// site on Vercel is self-contained. Run before every deploy.
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src", "analytics.mjs");
const dst = join(root, "app", "analytics.mjs");
if (!existsSync(src)) throw new Error("src/analytics.mjs missing");
copyFileSync(src, dst);
console.log("synced src/analytics.mjs -> app/analytics.mjs");
