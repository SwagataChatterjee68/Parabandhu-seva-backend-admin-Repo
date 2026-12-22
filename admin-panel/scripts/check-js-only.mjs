// Fails if any TypeScript source or config file exists in the admin panel
// (dependencies in node_modules and build output are ignored).
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const IGNORED_DIRS = new Set(["node_modules", ".next", ".next-e2e","test-results", "playwright-report", "blob-report", "coverage"]);
const FORBIDDEN = /\.(ts|tsx|mts|cts)$/i;
const FORBIDDEN_NAMES = new Set(["tsconfig.json"]);

const offenders = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) walk(join(dir, entry.name));
    } else if (FORBIDDEN.test(entry.name) || FORBIDDEN_NAMES.has(entry.name)) {
      offenders.push(relative(root, join(dir, entry.name)));
    }
  }
}
walk(root);

if (offenders.length > 0) {
  console.error("TypeScript files are not allowed in the admin panel:");
  for (const file of offenders) console.error(`  - ${file}`);
  process.exit(1);
}
console.log("OK: the admin panel contains JavaScript only (no .ts/.tsx files, no tsconfig.json).");
