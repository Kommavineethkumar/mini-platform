import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkStatusClaims } from "./status-claims.mjs";

const page = readFileSync(fileURLToPath(new URL("../public/index.html", import.meta.url)), "utf8");

test("the real homepage's status copy is honest", () => {
  assert.deepEqual(checkStatusClaims(page), []);
});

test("a hero without its status line is reported", () => {
  const stripped = page.replace(/<p class="fine">Beta prereleases[\s\S]*?<\/p>/, "");
  assert.match(checkStatusClaims(stripped)[0], /no status line/);
});

test("a hero that hides the signing state is reported", () => {
  const edited = page.replace("Installers are not notarized or code-signed yet, so macOS and Windows may warn on first open.", "Installers for macOS and Windows.");
  assert.match(checkStatusClaims(edited).join("\n"), /not notarized or code-signed/);
});

test("a Windows card that drops the SmartScreen warning is reported", () => {
  const edited = page.replace("The installer is unsigned and may trigger SmartScreen.", "");
  assert.match(checkStatusClaims(edited).join("\n"), /Windows card/);
});

test("a page that calls an installer signed is reported", () => {
  const edited = page.replace("<h3>Linux</h3>", "<h3>Linux</h3><p>The Windows installer is code-signed.</p>");
  assert.match(checkStatusClaims(edited).join("\n"), /code-signed/);
});
