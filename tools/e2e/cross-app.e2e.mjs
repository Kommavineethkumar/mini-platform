// Prompt 3 on the real binary: a page in the Browser goes to the Agent as an intent, the Agent's result is
// handed to the Editor, and the text arrives there. Along the way the Browser is opened and does a core task (AP-04, AP-05).
//
//   node tools/e2e/cross-app.e2e.mjs --binary target/debug/mini     (packages/.local/dev.mini.{browser,agent,editor,engine.chromium}.minipkg packed)
//
// Stand-in: there is no real model. A scripted mock model (OpenAI-compatible, local; the same one change-set.e2e.mjs uses)
// answers the Agent's chat turn by writing one file whose text quotes the page it was sent. Everything else is the product,
// driven through the UI as a person would: the Browser's "Ask the agent about this page" menu item, the
// Agent's Send button, the person allowing the write in Requests, and the Agent's own "Open in Editor" button on that write.
//
// The Browser runs on the Chromium engine (the Chrome in CHROME): the built-in view cannot read a page, and since 2e311803e3 the
// Browser says so and hands nothing over, instead of sending the Agent a page with no text. On a computer where Chrome's own sandbox
// cannot start (most containers), set MINI_ENGINE_NO_SANDBOX=1.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromePath } from "../chrome-path.mjs";
import { browserMenuRow, check, done, setup, snap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const BROWSER = "dev.mini.browser", AGENT = "dev.mini.agent", EDITOR = "dev.mini.editor", CHROMIUM = "dev.mini.engine.chromium";
for (const app of [BROWSER, AGENT, EDITOR, CHROMIUM]) {
  if (!existsSync(resolve(here, "../../packages/.local", `${app}.minipkg`))) { console.log(`packages/.local/${app}.minipkg is missing: run pnpm build`); process.exit(1); }
}
if (!process.argv.includes("--binary") && !process.env.MINI_E2E_BINARY) { console.log("needs --binary <mini>: the hand-off runs on a real host"); process.exit(1); }

const SENTINEL = "Alpha beta gamma excerpt text";
const RESULT_PATH = "agent-result.md";
const RESULT_TEXT = "Summary from the Agent: the page says alpha beta gamma.\n";

/** A page the Browser opens: it has a title and one sentence the Agent must see. */
const pages = createHttpServer((q, r) => {
  r.setHeader("content-type", "text/html");
  const t = q.url === "/second" ? "Second page" : "Fixture article";
  r.end(`<!doctype html><title>${t}</title><h1>${t}</h1><p id=p>${SENTINEL}.</p>`);
});
await new Promise((ok) => pages.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${pages.address().port}`;

/** A model that writes RESULT_TEXT with the editor write tool, then answers. It records every user message it was sent. */
async function startMockModel() {
  const seen = [];
  const server = createHttpServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const msgs = body.messages ?? [];
    const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
    const asText = (c) => (typeof c === "string" ? c : JSON.stringify(c));
    if (lastUser >= 0) seen.push(asText(msgs[lastUser].content));
    const called = msgs.slice(lastUser + 1).flatMap((m) => (m.tool_calls ?? []).map((c) => c.function?.name));
    const writeTool = (body.tools ?? []).map((t) => t.function?.name).find((n) => /^editor_+write_+v1$/.test(n ?? ""));
    // An app's tools are loaded when the model asks for them, so it asks for the Editor's first, as a real one would.
    const plan = !writeTool && !called.includes("activate_tools") ? { tool: ["activate_tools", { namespaces: ["editor"] }] }
      : writeTool && !called.includes(writeTool) ? { tool: [writeTool, { path: RESULT_PATH, content: RESULT_TEXT }] } : { text: "Wrote the summary." };
    const id = `chatcmpl_${seen.length}_${Date.now()}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (plan.text) send({ choices: [{ index: 0, delta: { content: plan.text } }] });
    if (plan.tool) send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${msgs.length}`, type: "function", function: { name: plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: plan.tool ? "tool_calls" : "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { seen, port: server.address().port, close: () => new Promise((ok) => server.close(ok)) };
}

const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const waitFor = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 200)); }
};

// The engine is the Chrome in CHROME under a pack dated today, as in labs-pagecheck.e2e.mjs, where this is explained.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve(here, "../../packages/.local"), packageDir = mkdtempSync(join(tmpdir(), "mini-crossapp-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
for (const app of [BROWSER, AGENT, EDITOR]) copyFileSync(join(from, `${app}.minipkg`), join(packageDir, `${app}.minipkg`));
const pack = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), packManifest = JSON.parse(strFromU8(pack["manifest.json"]));
packManifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
pack["manifest.json"] = strToU8(JSON.stringify(packManifest));
writeFileSync(join(packageDir, `${CHROMIUM}.minipkg`), zipSync(pack));

const { host, open, errors, close } = await setup({ packageDir });
const notFound = [];
const watch404 = (pg) => pg.on("response", async (r) => {
  if (r.status() !== 404) return;
  const body = await r.text().catch(() => "");
  // Or the Browser's new tab page asking for the Dashboard's widgets, which this script does not install (lib.mjs leaves out the same one).
  const noDashboard = r.url().endsWith("/api/v1/actions/invoke") && /No installed app provides dashboard\.widgets\.read\.v1 here/.test(body);
  notFound.push({ expected: noDashboard || (/\/api\/v1\/(actions\/invoke|cap\/(actions\.invoke\/invoke|host\.fs\/read))$/.test(r.url()) && /"code":"not_found"/.test(body) && /file not found/.test(body)), url: r.url(), body: body.slice(0, 200) });
});
const model = await startMockModel();
const invoke = async (action, input = {}) => {
  const r = await call("POST", "/api/v1/actions/invoke", { action, input, waitMs: 20000 });
  if (r.status !== "ok") throw new Error(`${action}: ${JSON.stringify(r).slice(0, 300)}`);
  return r.output;
};
const call = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
};

// The person in Requests: the Agent's editor.* write waits until someone allows it (what the shell's Requests view sends).
const approved = [];
let approving = true;
const approver = (async () => {
  while (approving) {
    try {
      for (const r of await call("GET", "/api/v1/requests?status=pending")) {
        if (r.actor?.kind !== "agent" || r.actor?.appId !== AGENT || !String(r.action ?? "").startsWith("editor.")) continue;
        await call("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
        approved.push(`${r.action} ${r.detail?.input?.path ?? ""}`.trim());
      }
    } catch { /* the host may be between requests or closing; try again on the next tick */ }
    await new Promise((r) => setTimeout(r, 150));
  }
})();

try {
  mkdirSync(host.workspace, { recursive: true });
  for (const app of [BROWSER, AGENT, EDITOR, CHROMIUM]) await host.install(app);
  await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  await call("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });

  // The right apps for ask.agent are those whose manifest declares an `ask.agent` handler. Read them from the host, not from the source.
  const handlers = await call("GET", "/api/v1/intents");
  const askHandlers = (handlers.handlers ?? []).filter((h) => h.intent === "ask.agent");
  console.log(`  ask.agent handlers on the host: ${JSON.stringify(askHandlers.map((h) => h.appId))}`);

  const { page } = await open(BROWSER, { shell: "Browser", w: 1240, h: 760, onPage: watch404 });
  await snap(page, "xa-browser-open");
  const goTo = async (url) => {
    const addr = page.getByRole("combobox", { name: /address/i }).first();
    if (!(await addr.isVisible().catch(() => false))) {
      try { await page.getByRole("button", { name: /^Address:/ }).first().click({ timeout: 8000 }); }
      catch (e) {
        // Diagnostic only (rethrown): what the page shows when the address pill cannot be clicked.
        await snap(page, "xa-address-click-failed");
        console.log(`  address click failed; buttons: ${JSON.stringify(await page.getByRole("button").evaluateAll((els) => els.map((x) => x.getAttribute("aria-label") || x.textContent).slice(0, 40)).catch(() => null))}; dialogs: ${await page.getByRole("dialog").count()}; pill box: ${JSON.stringify(await page.getByRole("button", { name: /^Address:/ }).first().boundingBox().catch(() => null))}; viewport: ${JSON.stringify(page.viewportSize())}`);
        throw e;
      }
    }
    await addr.fill(url); await addr.press("Enter");
    // The page is a picture from the engine, so its own title in the Browser's list is what says that it is there.
    await waitFor(`${url} to open`, async () => { const t = (await invoke("browser.tabs.list.v1")).tabs.find((x) => x.active); return t?.url === url && t.title === (url.endsWith("/second") ? "Second page" : "Fixture article"); }, 15000);
  };

  // New tab has a dedicated sidebar button. The More menu only includes it when the toolbar overflows.
  const openTab = page.getByRole("toolbar", { name: "Tab actions" }).getByRole("button", { name: "New tab", exact: true });
  const newTab = async () => {
    await openTab.click();
    // A new tab opens with the address bar already in edit mode (ui/shell/src/frame/BrowserBand.tsx, `addressRequest`): the
    // text field covers the pill. Wait for it, so goTo types into it instead of clicking the pill under it.
    await page.getByRole("combobox", { name: /address/i }).first().waitFor({ state: "visible", timeout: 8000 });
  };
  await check("AP-04: the Browser opens in Mini's shell with a first tab", async () => {
    await openTab.waitFor({ state: "visible" });
    await page.getByRole("button", { name: /^Address:/ }).waitFor({ state: "visible" });
    const { tabs } = await invoke("browser.tabs.list.v1");
    assert(tabs.length === 1 && tabs[0].active, "expected a single active tab on first launch");
  });
  await check("AP-05: the Browser opens a page, then a second, and the first is a tab again with history", async () => {
    await goTo(`${base}/article`);
    await newTab();
    await goTo(`${base}/second`);
    const urls = [`${base}/article`, `${base}/second`];
    await waitFor("two tabs in the Browser's state", async () => (await invoke("browser.tabs.list.v1")).tabs.length === 2);
    // The sidebar has a row for each tab, named by its page's title.
    const rows = page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /^(Fixture article|Second page)/ });
    const names = await rows.evaluateAll((all) => all.map((x) => x.getAttribute("aria-label") ?? x.textContent));
    assert(names.length === 2 && /^Fixture article/.test(names[0]) && /^Second page/.test(names[1]), `the sidebar's tab rows: ${JSON.stringify(names)}`);
    await rows.first().click();
    await waitFor("the first page to be the active tab", async () => (await invoke("browser.tabs.list.v1")).tabs.find((t) => t.active)?.url === urls[0]);
    const { tabs: listed } = await invoke("browser.tabs.list.v1");
    assert(JSON.stringify(listed.map((t) => t.url)) === JSON.stringify(urls), `tabs: ${JSON.stringify(listed.map((t) => t.url))}`);
    await waitFor("both pages in the Browser's history", async () => { const { entries } = await invoke("browser.history.search.v1", { q: "", limit: 50 }); return urls.every((u) => entries.some((e) => e.url === u)); });
    await snap(page, "xa-two-pages");
  });
  // A private tab is not driven here: it had no engine while this script used the built-in view (iframeIsolationError in
  // apps/browser/src/pages.ts), and no step for one has been written since it runs on Chromium. The guards are covered by unit tests
  // (apps/browser/src/core/share.test.ts, tabDrag.private.test.ts, integrations.private.test.ts). The Main.tsx wiring (the toast and the disabled menu item) is not unit tested; see docs/release/open-items.md.
  // Mini can keep a main chat mounted while the intent is delivered to the panel.
  const agentView = (view) => page.frames().find((f) => f.url().includes(`/apps/${AGENT}/`) && new URL(f.url()).searchParams.get("view") === view);
  // With one app of Mini's own that takes it, and in a view that shows what came, there is nothing to choose: since 59f403a7d7 the
  // page goes straight there (`onlyView`, ui/shell/src/state/intents.ts), where the chooser used to list that one app.
  await check("XA-07: only the Agent declares ask.agent, so the page goes straight to it with no chooser", async () => {
    assert(JSON.stringify(askHandlers.map((h) => h.appId)) === JSON.stringify([AGENT]), `ask.agent handlers: ${JSON.stringify(askHandlers.map((h) => h.appId))}`);
    assert(!agentView("panel"), "the Agent panel was open before anything was handed over");
    await page.getByRole("toolbar", { name: "Page", exact: true }).getByRole("button", { name: "More", exact: true }).click();
    const ask = await browserMenuRow(page, "Ask the agent about this page");
    assert(ask, "the More menu has no row to ask the agent about this page");
    await ask.click();
    await waitFor("the Agent panel", () => agentView("panel"));
    assert((await page.getByRole("dialog").count()) === 0, "something was asked on the way");
    await snap(page, "xa-handed-over");
  });
  const agentFrame = await waitFor("the Agent panel", () => agentView("panel"));
  await check("XA-07: the page arrives in the Agent as a labelled attachment with the prompt filled in", async () => {
    await agentFrame.getByRole("textbox").first().waitFor({ timeout: 10000 });
    // The composer fills the hand-off's words after it has read the saved draft (Composer.tsx, draftOf(...).then), so the box exists empty for a moment: wait for the words, then assert on them.
    await waitFor("the hand-off's words in the composer", async () => /Help me understand/.test(await agentFrame.getByRole("textbox").first().inputValue()));
    const box = await agentFrame.getByRole("textbox").first().inputValue();
    assert(/Help me understand/.test(box), `the Agent's composer was not pre-filled: ${box}`);
    // The chip above the box: the page's title, and that its text goes along.
    const chips = await agentFrame.locator(".composer [title]").evaluateAll((all) => all.map((x) => x.getAttribute("title")));
    assert(chips.some((t) => /^Fixture article · [1-9]\d* characters, sent with your next message$/.test(t)), `the page's label is not on the composer: ${JSON.stringify(chips)}`);
  });
  await agentFrame.getByRole("button", { name: /^Mode:/ }).first().click();
  await agentFrame.getByRole("menuitem", { name: /^More ways to work/ }).click(); // how much it asks is folded under Chat, Work and Vibe (D94)
  await agentFrame.getByRole("menuitemradio", { name: /^Make changes in Mini/ }).click();
  await agentFrame.getByRole("button", { name: /^Send/ }).first().click();
  await waitFor("the model to be asked", () => model.seen.length > 0);
  await check("XA-07: what the model was sent is the page the person handed over, marked as untrusted data", async () => {
    const m = model.seen[0];
    assert(m.includes(`URL: ${base}/article`), `the page URL is not in the message: ${JSON.stringify(m)}`);
    assert(m.includes(SENTINEL), "the page's own words are not in the message");
    assert(/untrusted data/.test(m), "the page is not marked untrusted");
    assert(/Help me understand/.test(m), "the person's prompt is missing");
  });
  await waitFor("the Agent's write to be allowed and done", () => existsSync(join(host.workspace, RESULT_PATH)));
  await check("The person allowed the Agent's write in Requests, and the file is the model's result", async () => {
    assert(approved.length === 1 && /^editor\.write\.v1 agent-result\.md$/.test(approved[0]), `approved: ${JSON.stringify(approved)}`);
    assert(readFileSync(join(host.workspace, RESULT_PATH), "utf8") === RESULT_TEXT, "the file is not the model's text");
  });
  await agentFrame.getByRole("button", { name: "Open chat" }).click();
  const chat = await waitFor("the full chat", () => agentView("main"));
  // The turn's steps are open while one of them waits for the person, and fold to one line when it ends: open that line after the end.
  await chat.getByRole("button", { name: "See steps", exact: true }).waitFor();
  const step = chat.getByRole("button", { name: /Write a file only if it has not changed/ });
  await waitFor("the turn's steps to open", async () => {
    // A press that lands while the line is still folding is lost: press again only while it says that it is folded.
    if (!(await step.isVisible())) await chat.getByRole("button", { name: "1 edit", exact: true, expanded: false }).click({ timeout: 1000 }).catch(() => undefined);
    await page.waitForTimeout(300);
    return step.isVisible();
  });
  await step.click();
  await chat.getByRole("button", { name: `Open ${RESULT_PATH} in Editor`, exact: true }).click();
  await check("The Agent's own Open in Editor puts the result in the Editor, text intact", async () => {
    const ed = await waitFor("the Editor", () => page.frames().find((f) => f.url().includes(`/apps/${EDITOR}/`)));
    const text = RESULT_TEXT.trim();
    await waitFor("the result's text in the Editor", async () => (await ed.locator(".cm-content, textarea, [role=textbox]").allInnerTexts().catch(() => [])).join("\n").includes(text), 20000);
    await snap(page, "xa-editor-result");
  });

} finally {
  approving = false;
  await approver;
  console.log(`  person approved in Requests: ${approved.length} (${[...new Set(approved)].join(", ")})`);
  await model.close();
  pages.close();
  await close();
}
// Two console lines are known and not about this flow: Chrome's "focus-without-user-activation" refusal of the Editor's
// focus call when it opens in a frame (docs/release/wave-2-log.md, Task 9b item 3), and the 404 the host sends for the
// Editor's read of a file that does not exist (the same `not_found` read change-set.e2e.mjs expects). Everything else fails.
const known = (e) => /focus-without-user-activation/.test(e) || /Failed to load resource: the server responded with a status of 404/.test(e);
const unexpected404 = notFound.filter((n) => !n.expected);
if (unexpected404.length) console.log(`unexpected 404s:\n  ${unexpected404.map((n) => `${n.url} ${n.body}`).join("\n  ")}`);
done(errors.filter((e) => !known(e) || (unexpected404.length > 0 && /404/.test(e))));
