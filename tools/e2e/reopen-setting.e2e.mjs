// CUT-D AC-1 rehearsal on Linux / headless Chrome. macOS GUI acceptance requires a separate run.
// From the repository root after building the host, shell and Editor package:
// MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_HOME="$(mktemp -d)" MINI_SHOTS=/tmp/reopen-shots \
// CHROME=/usr/bin/google-chrome node tools/e2e/reopen-setting.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { shots, startRealHost } from "./lib.mjs";

const arg = process.argv.indexOf("--binary");
assert.ok(arg > 0 && process.argv[arg + 1], "Pass --binary target/debug/mini");
assert.equal(process.env.MINI_DEV_UI, resolve("ui/shell/dist"));
assert.equal(process.env.MINI_KEYSTORE, "keyfile");
assert.ok(process.env.MINI_HOME && process.env.MINI_SHOTS);
const host = await startRealHost(resolve(process.argv[arg + 1]));
const editor = "dev.mini.editor";
const key = "general.reopenWindowsAndTabs";
async function api(method, path, body, token = host.shellToken) {
  const res = await fetch(host.url + "/api/v1/" + path, { method,
    headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.ok(res.ok, method + " " + path + " returned " + res.status);
  return res.json();
}
async function until(label, predicate) {
  const deadline = Date.now() + 15000;
  while (!await predicate()) {
    assert.ok(Date.now() < deadline, label);
    await delay(100);
  }
}
let browser;
try {
  await host.install(editor);
  for (const name of ["first.txt", "second.txt"]) writeFileSync(join(host.workspace, name), "one\ntwo");
  const { token } = await api("POST", "apps/" + editor + "/token", {});
  const session = async () => (await api("POST", "cap/storage.kv/get",
    { key: "mini.editor.open.v1:" + encodeURIComponent(host.workspaceId) }, token)).value;
  browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ["--no-proxy-server"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  const editorSelector = 'iframe[data-item][src*="/apps/dev.mini.editor/"][src*="?view=main&"]';
  const frame = page.frameLocator(editorSelector + ":visible");
  const editorButton = page.locator('button.app-btn[aria-label="Editor"]:visible').first();
  const file = name => frame.getByRole("treeitem", { name, exact: true });
  const openFiles = frame.getByRole("tablist", { name: "Open files", exact: true });
  const tabs = openFiles.getByRole("tab");
  const selected = name => openFiles.locator('[role="tab"][aria-selected="true"][title="' + name + '"]');
  async function savedEditorPane() {
    const id = await page.locator(editorSelector + ":visible").getAttribute("data-item");
    assert.ok(id);
    await until("shell did not save the Editor pane", async () => {
      const layout = await api("GET", "layout?workspace=" + encodeURIComponent(host.workspaceId));
      return layout.panes?.some(p => p.appId === editor && p.id === id);
    });
    return id;
  }
  const screenshot = name => page.screenshot({ path: join(shots, "reopen-" + name + ".png") });
  async function toggle(from) {
    await page.locator('.sb-foot button[aria-label="Settings"]').click();
    const control = page.getByRole("switch", { name: "Reopen windows and tabs", exact: true });
    await control.waitFor();
    assert.equal(await control.getAttribute("aria-checked"), String(from));
    await control.click();
    await until("setting was not persisted", async () => (await api("GET", "settings"))[key] === !from);
  }

  assert.equal((await api("GET", "settings"))[key], true);
  await page.goto(host.url);
  await editorButton.click();
  await file("first.txt").click();
  await selected("first.txt").waitFor();
  await file("second.txt").click();
  await selected("second.txt").waitFor();
  await frame.locator(".cm-content").press("Control+End");
  await frame.getByText("Ln 2, Col 4", { exact: true }).waitFor();
  // Selection changes schedule a debounced write. Wait for that snapshot before reloading.
  await until("Editor did not save both tabs and cursor", async () => {
    const s = await session();
    if (process.env.MINI_DEBUG) console.error("[session]", JSON.stringify(s));
    return s?.paths.join(",") === "first.txt,second.txt" && s.active === "second.txt" && s.line === 2 && s.column === 4;
  });
  const defaultPane = await savedEditorPane();
  await page.reload();
  await selected("second.txt").waitFor();
  await frame.getByText("Ln 2, Col 4", { exact: true }).waitFor();
  assert.deepEqual(await tabs.evaluateAll(tabs => tabs.map(t => t.title)), ["first.txt", "second.txt"]);
  assert.equal(await page.locator(editorSelector + ":visible").getAttribute("data-item"), defaultPane);
  await screenshot("default");

  await toggle(true);
  await page.reload();
  await page.getByRole("region", { name: "Empty pane 1", exact: true }).waitFor();
  assert.equal(await page.locator("iframe[data-item]").count(), 0);
  await screenshot("off");
  await editorButton.click();
  await file("first.txt").waitFor();
  await until("Editor did not finish its empty session", async () => !await session());
  assert.equal(await tabs.count(), 0);

  await toggle(false);
  await editorButton.click();
  await file("first.txt").click();
  await selected("first.txt").waitFor();
  await until("Editor did not remember the new session", async () => (await session())?.active === "first.txt");
  const newPane = await savedEditorPane();
  await page.reload();
  await selected("first.txt").waitFor();
  assert.equal(await tabs.count(), 1);
  assert.equal((await api("GET", "settings"))[key], true);
  assert.equal(await page.locator(editorSelector + ":visible").getAttribute("data-item"), newPane);
  await screenshot("on-again");
} finally {
  try { await browser?.close(); } finally { await host.close(); }
}
