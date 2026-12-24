import assert from "node:assert/strict";
import { test } from "node:test";
import { withVersions } from "./sync-versions.mjs";

const card = (slug, v) => `<a class="app-card" href="#app-${slug}"><span class="app-ver">v${v}</span></a>`;
const detail = (id, v) => `<code>${id}</code> · v${v} · Work`;

test("each app gets its own version, in its card and its description", () => {
  const html = card("notes", "1.0.0") + card("engine-chromium", "0.1.0") + detail("dev.mini.notes", "1.0.0") + detail("dev.mini.engine.chromium", "0.1.0");
  const next = withVersions(html, [{ manifest: { id: "dev.mini.notes", version: "1.7.0" } }, { manifest: { id: "dev.mini.engine.chromium", version: "0.2.0" } }]);
  assert.equal(next, card("notes", "1.7.0") + card("engine-chromium", "0.2.0") + detail("dev.mini.notes", "1.7.0") + detail("dev.mini.engine.chromium", "0.2.0"));
});

test("an app with no card changes nothing", () => {
  assert.equal(withVersions(card("notes", "1.0.0"), [{ manifest: { id: "dev.mini.new", version: "2.0.0" } }]), card("notes", "1.0.0"));
});
