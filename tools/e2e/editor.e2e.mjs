// End-to-end check of Editor against the dev host: real files in a temp workspace, real packaged build, CodeMirror in the sandboxed iframe.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const ws = t.host.workspace;
const put = (p, c) => { mkdirSync(join(ws, p, ".."), { recursive: true }); writeFileSync(join(ws, p), c); };
put("src/lib.rs", 'pub enum Slot {\n    Sidebar,\n    FullPage,\n}\n\nimpl Slot {\n    pub fn from_manifest(s: &str) -> Option<Slot> {\n        match s {\n            "sidebar-panel" => Some(Slot::Sidebar),\n            _ => None,\n        }\n    }\n}\n');
put("src/main.rs", "fn main() {\n    println!(\"hello\");\n}\n");
put("crates/mini-host/manifest.rs", "// manifest\npub struct Manifest;\n");
put("apps/counter/manifest.json", '{\n  "id": "counter",\n  "slots": ["pane"]\n}\n');
put("README.md", "# Demo\n\nSome *markdown* with `code`.\n");
put("style.css", "body { color: red; }\n");
put("index.html", "<!doctype html><title>x</title>\n");
put("app.ts", "export const x: number = 1;\n");
put("node_modules/dep/index.js", "module.exports = 1;\n");
put(".git/config", "[core]\n");
writeFileSync(join(ws, "logo.bin"), Buffer.from([0, 1, 2, 0, 255, 0, 9]));
const api = async (action, input) => (await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) })).json();
/** Away from the Editor and back, as when another app was shown: a view that is shown already is not told so again. */
const backAgain = (page) => page.evaluate(() => { for (const visible of [false, true]) window.__shell.send({ type: "visibility", visible }); });
const text = (frame) => frame.locator(".cm-content").innerText();

// The console lines this script allows: the browser's "Failed to load resource ... 400" for the Editor's text read of
// logo.bin, which the host refuses by design (not UTF-8); the Editor cannot know a file is binary without asking.
// Exactly two, one per view, each inside its own check: the main view's read when the binary-file check opens logo.bin,
// and the narrow view's read when it reopens the tabs the main view left in the session (logo.bin among them; App.tsx
// restoreTabs, session.ts). A view opened fresh knows nothing about the file, so that second read is the product working.
// The read is a POST to the shared host.fs/read route, so the console message's location names only the route; the
// file is named by the body of the request that got the 400. Any other 400, a third one, one in another view or check,
// any other console error or warning, or a pageerror still fails the run.
const EXPECTED_400 = "[dev.mini.editor] error: Failed to load resource: the server responded with a status of 400 (Bad Request)";
const EXPECTED_400_READS = [{ view: "main", during: "binary" }, { view: "narrow", during: "narrow" }];
let during = null; // which check is running: "binary", "narrow" or null
const seen400 = { console: [], responses: [] };
// The dev host has no host.fs/watch; the Editor asks for it and looks by itself when it is shown. Each 404 for that alone is allowed.
const MISSING_WATCH = "[dev.mini.editor] error: Failed to load resource: the server responded with a status of 404 (Not Found)";
let noWatch = 0;
const watch400 = (view) => (page) => {
  page.on("response", (r) => { if (r.status() === 404 && r.url().endsWith("/api/v1/cap/host.fs/watch")) noWatch++; });
  page.on("console", (m) => { if (m.type() === "error" && m.text().includes("status of 400")) seen400.console.push({ view, url: m.location().url, during }); });
  page.on("response", (r) => { if (r.status() === 400) seen400.responses.push({ view, url: r.url(), body: r.request().postData() ?? "", during }); });
};
const readPath = (body) => { try { return JSON.parse(body).path ?? ""; } catch { return ""; } };
const isLogoRead = (r) => /\/api\/v1\/cap\/host\.fs\/read$/.test(r.url) && readPath(r.body).endsWith("/logo.bin");
const isExpected400 = () => {
  if (seen400.console.length !== EXPECTED_400_READS.length || seen400.responses.length !== EXPECTED_400_READS.length) return false;
  return EXPECTED_400_READS.every(({ view, during: d }) => {
    const c = seen400.console.filter((x) => x.view === view && x.during === d);
    const r = seen400.responses.filter((x) => x.view === view && x.during === d);
    return c.length === 1 && r.length === 1 && isLogoRead(r[0]) && c[0].url === r[0].url;
  });
};
// The open tabs a session write the host accepted carries (session.ts: storage.kv setGuarded under mini.editor.open.v1:,
// sent 500 ms after the last change), or null for any other response.
const savedTabs = (r) => {
  if (!r.ok() || !/\/api\/v1\/cap\/storage\.kv\/setGuarded$/.test(r.url())) return null;
  try { const b = JSON.parse(r.request().postData() ?? ""); return b.key.startsWith("mini.editor.open.v1:") ? b.value?.paths ?? [] : null; } catch { return null; }
};
let mainTabs = []; // the main view's open tabs as the host last stored them
const watchMain = (page) => {
  watch400("main")(page);
  page.on("response", (r) => { const s = savedTabs(r); if (s) mainTabs = s; });
};

try {
  const { page, frame } = await t.open("dev.mini.editor", { w: 1100, h: 620, onPage: watchMain });
  await check("tree lists the workspace (hides .git, shows node_modules lazily)", async () => {
    await frame.waitForSelector('.trow:has-text("src")');
    const names = await frame.locator(".trow .t").allTextContents();
    assert.ok(names.includes("src") && names.includes("README.md") && names.includes("node_modules"));
    assert.ok(!names.includes(".git"));
    assert.equal(names[0], "apps"); // folders first, alphabetical
    await snap(page, "editor-empty-light");
  });

  await check("opens a file from the tree with syntax highlighting", async () => {
    await frame.click('.trow:has-text("src")');
    await frame.click('.trow:has-text("lib.rs")');
    await frame.waitForSelector(".cm-content");
    assert.match(await text(frame), /pub enum Slot/);
    await frame.waitForFunction(() => document.querySelectorAll(".cm-line span[class]").length > 3, null, { timeout: 5000 });
    assert.equal(await frame.locator('.tab[data-on="true"]').innerText(), "lib.rs");
    await snap(page, "editor-rust-light");
  });

  await check("editing marks the tab dirty; ⌘S/Ctrl+S saves to disk", async () => {
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n// edited by test");
    await frame.waitForSelector('.tab[data-on="true"] .dirty');
    await frame.waitForSelector("text=Unsaved");
    await page.keyboard.press("ControlOrMeta+s");
    await frame.waitForSelector('text="Saved"');
    assert.equal(await frame.locator('.tab[data-on="true"] .dirty').count(), 0);
    assert.match(readFileSync(join(ws, "src/lib.rs"), "utf8"), /\/\/ edited by test$/);
  });

  await check("quick open (Ctrl+P) finds files by fuzzy name", async () => {
    await page.keyboard.press("ControlOrMeta+p");
    await frame.waitForSelector(".qo input");
    await frame.fill(".qo input", "manif");
    await frame.waitForFunction(() => document.querySelectorAll(".qo .res").length === 2);
    const first = (await frame.locator(".qo .res .n").allTextContents());
    assert.ok(first.every((n) => n.startsWith("manif")), first.join());
    assert.equal((await frame.locator(".qo .res .n").allTextContents()).includes("main.rs"), false);
    await snap(page, "editor-quickopen-light");
    await frame.fill(".qo input", "mhm");
    await page.waitForTimeout(100);
    await page.keyboard.press("Enter");
    await frame.waitForSelector('.tab:has-text("manifest.rs")');
    assert.match(await text(frame), /pub struct Manifest/);
  });

  await check("go to line (Ctrl+G)", async () => {
    await frame.click('.tab button.name:has-text("lib.rs")');
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+g");
    await frame.waitForSelector(".cm-gotoLine input, .cm-panel input");
    await page.keyboard.type("7");
    await page.keyboard.press("Enter");
    await frame.waitForSelector("text=Ln 7,");
  });

  await check("find in file (Ctrl+F) opens the search panel and highlights matches", async () => {
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+f");
    await frame.waitForSelector(".cm-search");
    await page.keyboard.type("Slot");
    await frame.waitForFunction(() => document.querySelectorAll(".cm-searchMatch").length >= 3);
    await snap(page, "editor-find-light");
    await page.keyboard.press("Escape");
  });

  await check("closing a dirty tab asks first; “Don't save” leaves the disk untouched", async () => {
    await frame.click('.tab button.name:has-text("manifest.rs")');
    await frame.click(".cm-content");
    await page.keyboard.type("// unsaved");
    await frame.waitForSelector('.tab[data-on="true"] .dirty');
    await frame.click('button[aria-label="Close manifest.rs"]');
    await frame.waitForSelector('[role="dialog"]');
    await snap(page, "editor-close-dialog-light");
    await frame.locator('[role="dialog"] button.danger').dispatchEvent("click");
    await frame.waitForFunction(() => !document.querySelector('button[aria-label="Close manifest.rs"]'));
    assert.equal(readFileSync(join(ws, "crates/mini-host/manifest.rs"), "utf8"), "// manifest\npub struct Manifest;\n");
    await page.waitForTimeout(300); // let Chrome settle hit-testing after the backdrop-filter scrim goes away
  });

  await check("files changed outside the editor are picked up (clean tab reloads)", async () => {
    await frame.click('.trow:has-text("main.rs")');
    await frame.waitForSelector('.tab:has-text("main.rs")');
    await page.waitForTimeout(30);
    const w = await api("editor.write.v1", { path: "src/main.rs", content: "fn main() {\n    println!(\"changed by agent\");\n}\n" });
    assert.equal(w.status, "ok");
    await backAgain(page);
    await frame.waitForFunction(() => document.querySelector(".cm-content")?.textContent.includes("changed by agent"), null, { timeout: 5000 });
  });

  await check("a dirty tab whose file changed on disk shows a banner instead of overwriting", async () => {
    await frame.click(".cm-content");
    await page.keyboard.type("// mine ");
    await frame.waitForSelector('.tab[data-on="true"] .dirty');
    await api("editor.write.v1", { path: "src/main.rs", content: "fn main() {}\n" });
    await backAgain(page);
    await frame.waitForSelector('.mini-banner-text[aria-live="assertive"]:has-text("changed on disk")');
    assert.match(await text(frame), /mine/);
    // Both versions can be read side by side, and the draft goes on where it was.
    await frame.getByRole("button", { name: "Compare versions" }).click();
    const compare = frame.getByRole("dialog", { name: "Compare disk version and draft" });
    assert.equal(await compare.getByRole("region", { name: "Disk version" }).locator("pre").textContent(), "fn main() {}\n");
    assert.match(await compare.getByRole("region", { name: "Your draft" }).locator("pre").textContent(), /changed by agent[\s\S]*mine/);
    await compare.getByRole("button", { name: "Back to draft" }).click();
    await compare.waitFor({ state: "detached" });
    // A save is refused in words: neither version is written over.
    await frame.click(".cm-content");
    await page.keyboard.press("ControlOrMeta+s");
    await frame.getByText("Your draft is still open and has not overwritten it").first().waitFor();
    assert.equal(readFileSync(join(ws, "src/main.rs"), "utf8"), "fn main() {}\n");
    assert.match(await text(frame), /mine/);
    await frame.click('button:has-text("Compare versions")');
    await frame.click('button:has-text("Save your draft over it")');
    await frame.waitForSelector('.mini-banner-text:has-text("changed on disk")', { state: "detached" });
    await frame.waitForSelector('.tab[data-on="true"] .dirty', { state: "detached" });
    assert.match(readFileSync(join(ws, "src/main.rs"), "utf8"), /mine/);
  });

  await check("headless actions: read, write, and open-in-view", async () => {
    const r = await api("editor.read.v1", { path: "README.md" });
    assert.equal(r.output.content, "# Demo\n\nSome *markdown* with `code`.\n");
    const esc = await api("editor.read.v1", { path: "../outside.txt" });
    assert.equal(esc.error.code, "worker_error");
    const w = await api("editor.write.v1", { path: "notes/new.txt", content: "hi", createDirs: true });
    assert.equal(w.output.bytes, 2);
    assert.equal(readFileSync(join(ws, "notes/new.txt"), "utf8"), "hi");
    const o = await api("editor.open.v1", { path: "src/lib.rs", line: 8 });
    assert.deepEqual(o.output, { opened: true, path: "src/lib.rs" });
    await frame.waitForSelector("text=Ln 8,");
  });

  await check("binary files show a message instead of garbage; creating a file works", async () => {
    await frame.click('button[aria-label="Refresh files"]');
    during = "binary";
    try {
      await frame.click('.trow:has-text("logo.bin")');
      await frame.waitForSelector("text=binary file");
    } finally {
      during = null;
    }
    await frame.click('button[aria-label="New file"]');
    await frame.fill('[role="dialog"] input', "fresh.md");
    await frame.click('[role="dialog"] button:has-text("Create")');
    await frame.waitForSelector('.tab:has-text("fresh.md")');
    assert.equal(readFileSync(join(ws, "src/fresh.md"), "utf8"), "");
  });

  await check("dark theme", async () => {
    await frame.click('.tab button.name:has-text("lib.rs")');
    await page.evaluate(() => window.__shell.setTheme("dark"));
    await frame.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await snap(page, "editor-dark");
  });

  await check("narrow pane hides the tree behind a toggle; it reopens the session's tabs, the binary one as a note", async () => {
    // The narrow view reopens what the main view left open. Wait until the host holds a session with logo.bin and
    // fresh.md in it, so the view restores a known set rather than racing the 500 ms debounced write.
    const left = ["logo.bin", "src/fresh.md"];
    if (!left.every((p) => mainTabs.includes(p))) await page.waitForResponse((r) => left.every((p) => savedTabs(r)?.includes(p)));
    during = "narrow";
    try {
      const n = await t.open("dev.mini.editor", { slot: "pane", w: 520, h: 520, params: { path: "src/main.rs" }, onPage: watch400("narrow") });
      await n.frame.waitForSelector(".cm-content");
      assert.equal(await n.frame.locator(".tree-col").count(), 0);
      await n.frame.click('button[aria-label="Show files"]');
      await n.frame.waitForSelector(".tree-col");
      await snap(n.page, "editor-compact");
      await n.frame.click('button[aria-label="Hide files"]'); // the tree covers the tab strip in a narrow pane
      await n.frame.waitForSelector(".tree-col", { state: "detached" });
      await n.frame.click('.tab button.name:has-text("logo.bin")');
      await n.frame.waitForSelector('.center:has-text("logo.bin"):has-text("binary file")');
      assert.equal(await n.frame.locator(".cm-content").isVisible(), false); // the note, not the bytes as text
    } finally {
      during = null;
    }
  });

  await check("no workspace folder → offers to set one up", async () => {
    const { startDevHost } = await import("../dev-host/server.mjs");
    const h2 = await startDevHost({ port: 0, noWorkspace: true });
    const page2 = await t.browser.newPage({ viewport: { width: 900, height: 500 } });
    await page2.goto(`${h2.url}/shell?app=dev.mini.editor&w=800&h=400`);
    const f2 = await (await page2.waitForSelector("#frame")).contentFrame();
    await f2.waitForSelector("text=No workspace folder yet");
    await snap(page2, "editor-no-workspace");
    await f2.click('button:has-text("Set up a folder")');
    await page2.waitForFunction(() => window.__shell.messages.some((m) => m.type === "openView" && m.view === "settings"));
    await page2.close(); await h2.close();
  });
} finally {
  await t.close();
}
if (isExpected400()) {
  for (const { view, during: d } of EXPECTED_400_READS) {
    const i = t.errors.indexOf(EXPECTED_400);
    if (i < 0) break;
    t.errors.splice(i, 1);
    console.log(`  allowed expected console line (${view} view, ${d} check: host refuses a UTF-8 read of logo.bin, POST ${seen400.responses[0].url}): ${EXPECTED_400}`);
  }
} else if (seen400.responses.length || seen400.console.length) {
  console.log(`  400s seen, not the ${EXPECTED_400_READS.length} expected logo.bin reads: ${JSON.stringify(seen400)}`);
}
for (; noWatch > 0; noWatch--) {
  const i = t.errors.indexOf(MISSING_WATCH);
  if (i >= 0) t.errors.splice(i, 1);
}
done(t.errors);
