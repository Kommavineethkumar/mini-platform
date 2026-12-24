// Skills in the command bar, in a real browser: the real Palette and CSS through the harness's Vite server, and a real child frame
// registered as the Agent that answers the bar's commands the way the Agent app does. The bar lists the skills of an open Agent
// view while another app's pane is in front; a typed skill name says "Press Return to run it" ("Press Enter" off a Mac) and Return sends `palette.skill`
// with `run: true` and closes the bar; a partial name sends no `run`; "Browse skills" asks the Agent for its Skills sheet.
// Run through the shared harness: `pnpm --filter @mini/shell test:browser` (needs Chrome, CHROME_PATH).
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const BASE = process.env.TEST_BASE_URL;
assert.ok(BASE, "TEST_BASE_URL is set by the browser harness");
const FIXTURE = `${BASE}/palette-skills.fixture.html`;
const html = `<!doctype html><html><head><link rel="stylesheet" href="/src/../../kit/src/tokens.css"></head>
<body style="margin:0"><div id="root"></div><iframe id="agent" srcdoc="<!doctype html><script>
window.addEventListener('message', (e) => {
  const m = e.data;
  if (!m || m.mini !== 1 || m.type !== 'command') return;
  parent.postMessage({ mini: 1, type: 'command.seen', name: m.name, args: m.args }, '*');
  const out = m.name === 'palette.skills'
    ? { skills: [{ name: 'triage', description: 'Sort the inbox', source: 'your skills folder' }, { name: 'summarize', description: 'Summarize a note', source: 'the app dev.mini.notes' }] }
    : { ok: true };
  parent.postMessage({ mini: 1, type: 'commandResult', re: m.id, output: out }, '*');
});
</script>"></iframe><script type="module">
import { h, render } from "/@id/preact";
import { Palette } from "/src/frame/Palette.tsx";
import { registerFrame } from "/src/frame/bridge.ts";
import { apps, focusedId, layout, paletteOpen } from "/src/state/store.ts";
const app = (id, name, category) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });
apps.value = [app("dev.mini.agent", "Agent", "agent"), app("dev.mini.editor", "Editor", "developer")];
layout.value = { mode: 1, items: [{ id: "ed1", appId: "dev.mini.editor", viewId: "main", slot: "pane" }, { id: "ag1", appId: "dev.mini.agent", viewId: "main", slot: "pane" }] };
focusedId.value = "ed1";
window.__seen = [];
window.addEventListener("message", (e) => { if (e.data && e.data.type === "command.seen") window.__seen.push({ name: e.data.name, args: e.data.args }); });
const frame = document.getElementById("agent");
const { ctx } = registerFrame({ itemId: "ag1", appId: "dev.mini.agent", win: frame.contentWindow, hostOrigin: location.origin, handler: () => {} });
ctx.ready = true;
window.__lab = { paletteOpen };
render(h(Palette, {}), document.getElementById("root"));
window.__ready = true;
</script></body></html>`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route(FIXTURE, (route) => route.fulfill({ contentType: "text/html", body: html }));
  await page.route("**/api/v1/dev/shell-token", (route) => route.fulfill({ json: { token: "lab" } }));
  await page.route("**/api/v1/**", (route) => (route.request().url().endsWith("/dev/shell-token") ? route.fallback() : route.fulfill({ status: 404, json: {} })));
  await page.goto(FIXTURE);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  const input = "[role='combobox']";
  const type = async (text) => { await page.fill(input, text); await page.waitForTimeout(300); };
  const open = async () => { await page.evaluate(() => { window.__lab.paletteOpen.value = true; }); await page.waitForSelector(input, { timeout: 5000 }); };
  const seen = (name) => page.evaluate((n) => window.__seen.filter((s) => s.name === n), name);

  // (1) tri: the Agent's skills show although the Editor's pane is in front; the row does not promise a run.
  await open();
  await type("tri");
  await page.waitForSelector("[role='option']:has-text('/triage')", { timeout: 5000 });
  const partial = await page.$eval("[role='option']:has-text('/triage')", (el) => el.textContent);
  assert.ok(partial.includes("Sort the inbox") && !partial.includes("to run it"), `a partial name only fills the box: ${partial}`);
  assert.ok((await seen("palette.skills")).length >= 1, "the bar asked the open Agent for its skills");

  // (2) triage: the row says it runs, and Return sends run: true and closes the bar.
  await type("triage");
  await page.waitForSelector("[role='option']:has-text('to run it')", { timeout: 5000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__lab.paletteOpen.value === false, null, { timeout: 5000 });
  await page.waitForFunction(() => window.__seen.some((s) => s.name === "palette.skill"), null, { timeout: 5000 });
  assert.deepEqual((await seen("palette.skill")).at(-1)?.args, { name: "triage", run: true });

  // (3) A partial name sends the skill without run.
  await open();
  await type("tri");
  await page.click("[role='option']:has-text('/triage')");
  await page.waitForFunction(() => window.__seen.filter((s) => s.name === "palette.skill").length === 2, null, { timeout: 5000 });
  assert.deepEqual((await seen("palette.skill")).at(-1)?.args, { name: "triage" });

  // (4) skills: Browse skills asks the Agent for its Skills sheet.
  await open();
  await type("skills");
  await page.waitForSelector("[role='option']:has-text('Browse skills')", { timeout: 5000 });
  await page.click("[role='option']:has-text('Browse skills')");
  await page.waitForFunction(() => window.__seen.some((s) => s.name === "palette.skills.browse"), null, { timeout: 5000 });

  // (5) A search that is not about skills shows no skill rows and no Browse skills.
  await open();
  await type("zzzz");
  assert.equal(await page.$("[role='option']:has-text('Browse skills')"), null);
  assert.equal(await page.$("[role='option']:has-text('/triage')"), null);
  assert.deepEqual(errors, []);
  console.log("paletteSkills.browser: ok");
} finally {
  await browser.close();
}
