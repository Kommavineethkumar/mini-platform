import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { builtInApps } from "../../app-version.mjs";
import { homepage, withVersions } from "./versions.mjs";

const card = (slug, v) => `<a class="app-card" href="#app-${slug}"><span class="app-ver">${v}</span></a>`;
const detail = (id, v) => `<code>${id}</code>${v} · Work`;
const app = (id, version) => ({ manifest: { id, version } });

test("each app gets its own version, in its card and its description", () => {
  const html = card("notes", "") + card("engine-chromium", "") + detail("dev.mini.notes", "") + detail("dev.mini.engine.chromium", "");
  const next = withVersions(html, [app("dev.mini.notes", "1.7.0"), app("dev.mini.engine.chromium", "0.2.0")]);
  assert.equal(next, card("notes", "v1.7.0") + card("engine-chromium", "v0.2.0") + detail("dev.mini.notes", " · v1.7.0") + detail("dev.mini.engine.chromium", " · v0.2.0"));
  assert.equal(withVersions(next, [app("dev.mini.notes", "1.8.0"), app("dev.mini.engine.chromium", "0.2.0")]), next.replaceAll("1.7.0", "1.8.0"));
});

test("an app with no card changes nothing", () => {
  assert.equal(withVersions(card("notes", ""), [app("dev.mini.new", "2.0.0")]), card("notes", ""));
});

test("the page is kept without versions, and shows every one when it is served", () => {
  const kept = readFileSync(new URL("../public/index.html", import.meta.url), "utf8"), apps = builtInApps();
  assert.equal(withVersions(kept, apps, () => ""), kept, "leave the versions out of public/index.html: build.mjs writes them");
  const page = homepage();
  assert.equal(page.match(/<span class="app-ver">v\d+\.\d+\.\d+</g).length, apps.length);
  for (const { manifest: m } of apps) assert.ok(page.includes(`<code>${m.id}</code> · v${m.version} · `), m.id);
});
