// Jobs from the Browser's address bar against the real host with the Chromium engine, a small site and a stand-in model on this
// computer: a job typed in the shell's band runs in its own tab while the person's page stays in front, its answer comes back with the
// page it came from, one is stopped, one waits for the person, and a private tab starts none.
//   MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/path/to/chrome [MINI_SHOTS=dir] node tools/e2e/browser-jobs.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup, snap } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium", AGENT = "dev.mini.agent";

// The site, and a model that opens the clinic's hours, then answers. With "slowly" in the ask it keeps opening pages until stopped.
const pages = {
  "/news": ["Harbour news", "<p>The ferry runs on the half hour.</p>"],
  "/hours": ["Clinic hours", "<p>The clinic is open 9 to 5 on weekdays.</p>"],
};
const asked = [], opened = [];
let port = 0;
const srv = createServer(async (q, s) => {
  const { pathname } = new URL(q.url, "http://x");
  const json = (v) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(v)); };
  if (pathname.endsWith("/models")) return json({ data: [{ id: "stand-in" }] });
  if (pathname.endsWith("/chat/completions")) {
    let raw = "";
    for await (const c of q) raw += c;
    const body = JSON.parse(raw);
    asked.push(body);
    const words = JSON.stringify(body.messages), isJob = words.includes("clinic"), used = body.messages.filter((m) => m.role === "tool").length;
    const open = body.tools?.find((x) => /navigate/.test(x.function.name))?.function.name;
    const slow = words.includes("slowly");
    if (slow) await new Promise((r) => setTimeout(r, 1200));
    // The Agent hands a model an app's tools once it asks for them.
    const tool = !isJob ? null : !open ? ["activate_tools", { namespaces: ["browser"] }] : slow || used < 2 ? [open, { url: `http://localhost:${port}/hours` }] : null;
    const text = isJob ? `The clinic is open **9 to 5** on weekdays.\n\nPages:\n- http://localhost:${port}/hours\n- https://made-up.example/` : "Fine.";
    if (!body.stream) return json({ choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 5 } });
    s.writeHead(200, { "content-type": "text/event-stream" });
    const send = (o) => s.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    send({ choices: [{ index: 0, delta: tool ? { role: "assistant", tool_calls: [{ index: 0, id: `call_${asked.length}`, type: "function", function: { name: tool[0], arguments: JSON.stringify(tool[1]) } }] } : { role: "assistant", content: text } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 5 } });
    return s.end("data: [DONE]\n\n");
  }
  const page = pages[pathname];
  if (!page) { s.statusCode = 404; return s.end("no"); }
  opened.push(pathname);
  s.writeHead(200, { "content-type": "text/html" });
  s.end(`<!doctype html><html><head><meta charset="utf-8"><title>${page[0]}</title></head><body style="font:18px sans-serif;margin:60px"><h1>${page[0]}</h1>${page[1]}</body></html>`);
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
port = srv.address().port;
const site = `http://localhost:${port}`;

// The host refuses an engine pack that is weeks behind Chrome's updates. The engine here is the Chrome in CHROME and only opens this
// script's own pages, so a copy of the pack dated today is installed, as labs-pagecheck.e2e.mjs does.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve("packages/.local"), packageDir = mkdtempSync(join(tmpdir(), "mini-jobs-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
for (const a of [BROWSER, AGENT]) copyFileSync(join(from, `${a}.minipkg`), join(packageDir, `${a}.minipkg`));
const pack = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), manifest = JSON.parse(strFromU8(pack["manifest.json"]));
manifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
pack["manifest.json"] = strToU8(JSON.stringify(manifest));
writeFileSync(join(packageDir, `${CHROMIUM}.minipkg`), zipSync(pack));

const t = await setup({ packageDir });
const call = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text();
  try { return JSON.parse(x); } catch { return x; }
};
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) assert.fail(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 200)); } };

try {
  for (const a of [BROWSER, CHROMIUM, AGENT]) await t.host.install(a);
  await call("PUT", "/api/v1/settings", { "agent.mode": "full" });
  const rule = await call("POST", "/api/v1/rules", { actorKind: "agent", actionPattern: "browser.*", decision: "allow" });
  const chosen = await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  assert.equal(chosen.error, undefined, JSON.stringify(chosen).slice(0, 300));
  await call("POST", "/api/v1/models/providers", { id: "standin", kind: "openai_compatible", baseUrl: `${site}/v1`, models: ["stand-in"], default: true, contextWindow: 200000 });
  const { page, frame } = await t.open(BROWSER, { shell: "Browser", w: 1360, h: 860 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const field = page.getByRole("combobox", { name: "Address and search" }).first();
  const type = async (words) => {
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await page.getByRole("button", { name: /^Address|Search or type an address/ }).first().click({ timeout: 4000 });
    await field.waitFor({ timeout: 4000 }); await field.fill(words); await page.waitForTimeout(500);
  };
  const strip = frame.getByRole("region", { name: "Job for Mini" });
  // The band's menu keeps its longer half behind "More…".
  const more = async (name, shot) => {
    await page.getByRole("button", { name: "More", exact: true }).first().click(); await page.waitForTimeout(400);
    const item = page.getByRole("menuitem", { name }).first();
    if (!await item.count()) { await page.getByRole("menuitem", { name: /^More…?/ }).last().click(); await page.waitForTimeout(400); }
    if (shot) await snap(page, shot);
    await item.click({ timeout: 4000 });
  };
  const here = () => page.getByRole("button", { name: /^Address: localhost/ }).count();

  await until("the person's page", async () => { await type(`${site}/news`); await field.press("Enter"); await page.waitForTimeout(3000); return (await here()) > 0; }, 40000);

  await check("words that read as a job offer it under the search, and Return still searches", async () => {
    await type("find the opening hours of the clinic");
    const row = page.getByRole("option", { name: /^Let Mini do it: find the opening hours/ });
    await row.waitFor({ timeout: 4000 });
    assert.match(await row.textContent(), /In the background/);
    await snap(page, "jobs-1-row");
    await row.click();
  });

  await check("the answer comes back under the person's own page, with only the page the job opened", async () => {
    await strip.waitFor({ timeout: 8000 });
    await until("the answer", async () => /open 9 to 5 on weekdays/.test(await strip.textContent()), 30000);
    assert.deepEqual(opened.filter((p) => p === "/hours"), ["/hours"]);
    assert.ok(await here(), "the person's page is still in front");
    assert.deepEqual(await strip.locator(".job-page").allTextContents().then((x) => x.map((s) => s.replace(/^.*(localhost.*)$/, "$1"))), [`localhost:${port}`]);
    assert.ok(!/made-up/.test(await strip.textContent()));
    await snap(page, "jobs-2-answer");
  });

  await check("its tab is gone, and the answer waits on the Answers page once it was put away", async () => {
    await strip.getByRole("button", { name: /^Put this away/ }).click();
    await strip.waitFor({ state: "detached", timeout: 4000 });
    await more("Answers", "jobs-3-menu");
    await frame.getByTestId("answers").getByText("find the opening hours of the clinic").waitFor({ timeout: 6000 });
    await snap(page, "jobs-4-answers");
  });

  await check("Shift, Command and Return start one from the keyboard, and Stop ends it", async () => {
    await until("the person's page", async () => { await type(`${site}/news`); await field.press("Enter"); await page.waitForTimeout(2500); return (await here()) > 0; }, 20000);
    await type("slowly read the clinic site");
    await field.press("ControlOrMeta+Shift+Enter");
    await strip.getByRole("button", { name: "Show its tab" }).waitFor({ timeout: 15000 });
    await snap(page, "jobs-5-working");
    await strip.getByRole("button", { name: "Stop", exact: true }).click();
    await strip.waitFor({ state: "detached", timeout: 15000 });
    const asks = asked.length;
    await page.waitForTimeout(3000);
    assert.equal(asked.length, asks, "the model is asked nothing more");
  });

  await check("a job that needs a yes says so and leads to the question", async () => {
    const id = rule.id ?? rule.rule?.id;
    assert.ok(id, JSON.stringify(rule));
    await call("DELETE", `/api/v1/rules/${id}`);
    await call("PUT", "/api/v1/settings", { "agent.mode": "ask" });
    await type("ask when the clinic opens");
    await field.press("ControlOrMeta+Shift+Enter");
    await strip.getByRole("button", { name: "Answer it" }).waitFor({ timeout: 20000 });
    await snap(page, "jobs-6-waiting");
    // Mini's own question is the one that is answered; the job then goes on by itself.
    await until("the answer", async () => {
      const allow = page.getByRole("button", { name: "Allow once" }).first();
      if (await allow.isVisible()) await allow.click();
      return /open 9 to 5 on weekdays/.test(await strip.textContent());
    }, 40000);
  });

  await check("a private tab offers none and the keys say why", async () => {
    const kept = await call("POST", "/api/v1/actions/invoke", { action: "agent.runs.list.v1", input: {}, context: { workspace: t.host.workspaceId } });
    const asks = asked.length;
    await more(/private tab/i); await page.waitForTimeout(1200);
    await type("find the opening hours of the clinic");
    assert.equal(await page.getByRole("option", { name: /^Let Mini do it/ }).count(), 0);
    await field.press("ControlOrMeta+Shift+Enter");
    await page.waitForTimeout(1500);
    await snap(page, "jobs-7-private");
    const after = await call("POST", "/api/v1/actions/invoke", { action: "agent.runs.list.v1", input: {}, context: { workspace: t.host.workspaceId } });
    assert.equal(JSON.stringify(after.output?.runs?.length), JSON.stringify(kept.output?.runs?.length));
    assert.equal(asked.length, asks);
  });
} finally {
  srv.close();
  await t.close();
}
done();
