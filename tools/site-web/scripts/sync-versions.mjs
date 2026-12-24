#!/usr/bin/env node
// Writes each app's version from packages/catalog.json into its card and description on the homepage.
// Run it after a version bump: `node tools/site-web/scripts/sync-versions.mjs`. check.mjs fails while the two differ.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { write as writeActions } from "../../build-actions-list.mjs";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The page with every known app's version replaced. An app with no card yet is left for check.mjs to name. */
export function withVersions(html, catalog) {
  let out = html;
  for (const { manifest: m } of catalog) {
    const slug = m.id.replace(/^dev\.mini\./, "").replace(/\./g, "-");
    out = out
      .replace(new RegExp(`(<a class="app-card" href="#app-${escapeRegExp(slug)}">(?:(?!</a>)[\\s\\S])*?<span class="app-ver">v)[^<]+`), (_, before) => before + m.version)
      .replace(new RegExp(`(<code>${escapeRegExp(m.id)}</code> · v)[^ <]+`), (_, before) => before + m.version);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const page = join(site, "public/index.html");
  const html = readFileSync(page, "utf8");
  const next = withVersions(html, JSON.parse(readFileSync(join(site, "../../packages/catalog.json"), "utf8")));
  if (next !== html) writeFileSync(page, next);
  console.log(next === html ? "The homepage already shows the catalog's versions." : "The homepage now shows the catalog's versions.");
  // The developer pages that list each app's actions are written with every version too.
  const pages = writeActions();
  if (pages.length) console.log(`${pages.length} pages of the list of actions were written again.`);
}
