// Each app's version, in its card and its description on the homepage.
// public/index.html leaves the places empty, so that raising an app's version changes nothing here (docs/dev/MERGING.md).
// build.mjs fills them for the site that is published, and serve.mjs for a look at it.
import { readFileSync } from "node:fs";
import { builtInApps } from "../../app-version.mjs";

const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const slugOf = (id) => id.replace(/^dev\.mini\./, "").replace(/\./g, "-");

/** The page with every app's version in it (`""`: the page as it is kept, with none). An app with no card yet is left for check.mjs to name. */
export function withVersions(html, apps, say = (m) => `v${m.version}`) {
  let out = html;
  for (const { manifest: m } of apps) {
    const words = say(m), detail = words && ` · ${words}`;
    out = out
      .replace(new RegExp(`(<a class="app-card" href="#app-${literal(slugOf(m.id))}">(?:(?!</a>)[\\s\\S])*?<span class="app-ver">)[^<]*`), (_, before) => before + words)
      .replace(new RegExp(`(<code>${literal(m.id)}</code>)(?: · v[^ <]+)?`), (_, before) => before + detail);
  }
  return out;
}

/** The homepage as people see it. */
export const homepage = () => withVersions(readFileSync(new URL("../public/index.html", import.meta.url), "utf8"), builtInApps());
