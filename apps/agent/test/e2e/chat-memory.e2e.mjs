// The chat's memory on the real host, in the built Agent: the meter in the message box explains itself, the details name what
// fills it and the ways to save, and Shorten changes the stored chat while the thread keeps its steps. A scripted model and a
// seeded chat; no provider is called.
//
//   MINI_HOST_BIN=target/debug/mini CHROME=<path> node apps/agent/test/e2e/chat-memory.e2e.mjs     (after `pnpm build`)
//   env: SHOTS=<dir> keeps pictures, light and dark, wide and narrow
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromePath } from "../../../../tools/chrome-path.mjs";
import { startMockModel } from "./mock-model.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const agentVersion = JSON.parse(readFileSync(resolve(root, "apps/agent/dist/manifest.json"), "utf8")).version;
const { chromium } = createRequire(`${root}/package.json`)("playwright-core");
const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || resolve(root, "target/debug/mini");
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = createNetServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const AGENT = "dev.mini.agent", CHAT = "memory-e2e", M = "claude-sonnet-5-5", MIN = 60_000;

/** A chat that read three pages (one of them twice) and a folder, was left for half an hour and picked up again. */
function seed(now) {
  const words = (n, seedWord) => Array.from({ length: n }, (_, i) => `${seedWord}${i % 97}`).join(" ");
  const reads = [
    ["c1", "browser__read__v1", { url: "https://hotels.example/lisbon" }, "Read page · hotels.example", words(2600, "room")],
    ["c2", "files__list__v1", { path: "~/Trips" }, "List a folder · Trips", words(2200, "file")],
    ["c3", "browser__read__v1", { url: "https://hotels.example/lisbon" }, "Read page · hotels.example", words(2600, "room")],
    ["c4", "browser__read__v1", { url: "https://trains.example/porto" }, "Read page · trains.example", words(2400, "train")],
  ];
  const history = [{ role: "user", content: "Find a hotel in Lisbon and a train to Porto." }];
  const steps = [];
  let full = 9000, t = now - 60 * MIN;
  for (const [id, name, input, title, text] of reads) {
    steps.push({ id: `m-${id}`, kind: "model", action: M, title: "Model", status: "ok", startedAt: t, endedAt: t + 4000, tokens: { inputTokens: full, cachedInputTokens: Math.max(0, full - 5200), outputTokens: 120 } });
    steps.push({ id: `t-${id}`, kind: "tool", action: name.replace(/__/g, "."), toolUseId: id, title, status: "ok", input, summary: "Read", startedAt: t + 4000, endedAt: t + 6000 });
    history.push({ role: "assistant", content: [{ type: "tool_use", id, name, input }] }, { role: "user", content: [{ type: "tool_result", toolUseId: id, content: text }] });
    full += 5200; t += MIN;
  }
  const tail = (at, use) => ({ id: `m-${at}`, kind: "model", action: M, title: "Model", status: "ok", startedAt: at, endedAt: at + 5000, tokens: use });
  steps.push(tail(t, { inputTokens: full, cachedInputTokens: full - 5200, outputTokens: 300 }));
  const back = t + 32 * MIN;
  history.push({ role: "assistant", content: "The Alfama hotel is the best fit, and the 9:39 train suits you." }, { role: "user", content: "Which has breakfast?" }, { role: "assistant", content: "The Alfama hotel, until 10:30." }, { role: "user", content: "Thanks" }, { role: "assistant", content: "Enjoy Lisbon." });
  const run = (id, s, start, answer) => ({ id, conversationId: CHAT, title: "Trip", prompt: "Trip", status: "done", startedAt: start, endedAt: start + 9000, model: M, mode: "ask", origin: "ui", research: false, maxSteps: 25, steps: s, segments: [...s.filter((x) => x.kind === "tool").map((x) => ({ type: "step", stepId: x.id })), { type: "text", text: answer }], grantsUsed: [], sources: [],
    tokens: s.reduce((u, x) => ({ inputTokens: u.inputTokens + (x.tokens?.inputTokens ?? 0), outputTokens: u.outputTokens + (x.tokens?.outputTokens ?? 0) }), { inputTokens: 0, outputTokens: 0 }) });
  const runs = [run("run-a", steps, now - 60 * MIN, "The Alfama hotel is the best fit, and the 9:39 train suits you."), run("run-b", [tail(back, { inputTokens: full + 400, cachedInputTokens: 0, outputTokens: 60 })], back, "The Alfama hotel, until 10:30.")];
  const result = history.flatMap((m) => (typeof m.content === "string" ? [] : m.content)).filter((b) => b.type === "tool_result").reduce((n, b) => n + Math.ceil(b.content.length / 3.5), 0);
  const conv = { id: CHAT, title: "Lisbon trip", createdAt: now - 61 * MIN, updatedAt: now, lastRunId: "run-b", lastStatus: "done", history,
    items: [{ kind: "user", id: "u1", at: now - 61 * MIN, text: "Find a hotel in Lisbon and a train to Porto." }, { kind: "run", id: "i1", at: now - 60 * MIN, runId: "run-a" }, { kind: "user", id: "u2", at: back - 1000, text: "Which has breakfast?" }, { kind: "run", id: "i2", at: back, runId: "run-b" }],
    context: { used: full + 460, window: 64_000, at: back, breakdown: { system: 3200, tools: 5400, memory: 420, pinned: 0, history: 700, toolResults: result } } };
  return { runs, conv };
}

const model = await startMockModel(0);
const port = await freePort(), host = `http://127.0.0.1:${port}`;
const profile = mkdtempSync(join(tmpdir(), "chat-memory-"));
const proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], { env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" }, stdio: "ignore" });
let browser;
const checks = [];
const check = (cond, what, detail) => { assert.ok(cond, `${what}${detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 400)}`}`); checks.push(what); console.log(`ok  ${what}`); };
try {
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = !!(await fetch(`${host}/api/v1/status`)); } catch { await sleep(100); } }
  assert.ok(up, `host failed to start: ${bin}`);
  const shell = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
  const api = async (method, path, body, token = shell) => {
    const r = await fetch(`${host}/api/v1${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    const v = await r.json();
    if (!r.ok) throw Error(`${path} ${r.status} ${JSON.stringify(v)}`);
    return v;
  };
  await api("POST", "/dev/link", { path: `${root}/apps/agent/dist` });
  await api("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], contextWindow: 64_000, default: true });
  const workspace = (await api("GET", "/contexts")).active.workspace;
  const token = (await api("POST", `/apps/${AGENT}/token`, { instance: "test" })).token;
  const kv = (op, body) => api("POST", `/cap/storage.kv/${op}`, body, token);
  const { runs, conv } = seed(Date.now());
  for (const r of runs) await kv("set", { key: `run:${r.id}`, value: r });
  await kv("set", { key: `conv:${CHAT}`, value: conv });
  await kv("set", { key: "conversations", value: [{ id: CHAT, title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt, lastRunId: "run-b", lastStatus: "done" }] });
  const stored = async () => (await kv("get", { key: `conv:${CHAT}` })).value;

  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
  const init = { mini: 1, type: "init", hostUrl: host, token, app: { id: AGENT, version: agentVersion }, view: { id: "main", instance: "test", slot: "pane", params: { conversationId: CHAT } }, context: { workspace }, theme: "light", settings: {} };
  const html = `<!doctype html><body style="margin:0"><iframe id="f" style="display:block;border:0;width:100vw;height:100vh" sandbox="allow-scripts allow-forms allow-modals" src="${host}/apps/${AGENT}/${agentVersion}/ui/index.html?view=main&instance=test"></iframe><script>addEventListener("message",(e)=>{const m=e.data;if(m?.mini===1&&m.type==="hello")e.source.postMessage({...${JSON.stringify(init)},re:m.id},"*")})</script>`;
  const problems = [];
  const open = async (size, view = "main") => {
    const page = await browser.newPage({ viewport: size });
    page.setDefaultTimeout(10_000);
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.route(`${host}/chat-memory`, (r) => r.fulfill({ contentType: "text/html", body: html.replace("view=main", `view=${view}`).replace('"id":"main"', `"id":"${view}"`) }));
    await page.goto(`${host}/chat-memory`);
    const f = page.frameLocator("#f");
    await f.locator(".meter").waitFor();
    const shot = async (name) => {
      if (!SHOTS) return;
      for (const theme of ["light", "dark"]) {
        await page.frames().find((x) => x.url().includes(`/apps/${AGENT}/`)).evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
        await sleep(250);
        await page.screenshot({ path: join(SHOTS, `${name}-${size.width > 700 ? "wide" : "narrow"}-${theme}.png`) });
      }
    };
    return { page, f, shot };
  };

  const { page, f, shot } = await open({ width: 1280, height: 860 });
  const button = (name) => f.getByRole("button", { name });
  await button(/^Conversation memory \d+% full/).click();
  const pop = f.getByRole("dialog", { name: "Conversation memory" });
  const said = await pop.innerText();
  check(/Conversation memory: \d+% full/.test(said) && said.includes("What tools brought back"), "the meter says how full the memory is and what fills it", said);
  check((await stored()).history[2].content[0].content.length > 10_000, "opening it changes nothing");
  await shot("1-meter");
  await pop.getByRole("button", { name: /ways to save in this chat/ }).click();
  const ways = f.getByRole("list", { name: "Ways to save in this chat" });
  const text = await ways.innerText();
  check(text.includes("It holds the same thing more than once") && text.includes("Mostly Read page · hotels.example"), "it finds the page that was read twice", text);
  check(text.includes("It read the whole chat again at full price") && text.includes("after a break of 5 minutes or more"), "it finds the chat read again after a break", text);
  await f.getByText("What takes the most room").click();
  await f.getByText("How it filled up").click();
  await shot("2-details");
  const before = Number(/(\d+)%/.exec(await f.locator(".meter").innerText())[1]);
  await ways.getByRole("button", { name: /^Shorten them/ }).click();
  await f.getByText(/^Made room\./).first().waitFor();
  const after = Number(/(\d+)%/.exec(await f.locator(".meter").innerText())[1]);
  check(after < before - 10, "shortening old results makes room", { before, after });
  const saved = await stored();
  check(saved.history[4].content[0].content.length < 1000 && saved.history.length === conv.history.length, "the stored memory holds the short text, with every call still answered");
  check(saved.items.length === conv.items.length, "the chat a person reads is as it was");
  await shot("3-after");
  await page.close();

  const small = await open({ width: 400, height: 820 });
  await small.f.locator(".meter").click();
  const box = await small.f.getByRole("dialog", { name: "Conversation memory" }).boundingBox();
  check(box && box.x >= 0 && box.x + box.width <= 400, "it fits a narrow panel", box);
  await small.shot("4-meter");
  await small.page.close();

  const panel = await open({ width: 380, height: 820 }, "panel");
  await panel.f.locator(".meter").click();
  await panel.f.getByRole("button", { name: "See details" }).click();
  check(/Ways to save/i.test(await panel.f.getByRole("dialog", { name: "Conversation memory" }).innerText()), "the side panel opens the details in place");
  await panel.shot("5-panel");
  check(problems.length === 0, "no page errors", problems);
  console.log(`${checks.length} checks passed`);
} finally {
  await browser?.close();
  proc.kill("SIGTERM");
  model.close?.();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(0);
