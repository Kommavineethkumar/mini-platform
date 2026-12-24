#!/usr/bin/env node
// What the agent does when a step fails, on a real host with the real apps: a scripted local model makes calls that fail on purpose
// (an id that is not there, a wrong value, a note the person keeps for reading, the same failing call over and over). Checked is what
// the model was told and how often the app was really called, from the host's own activity log. No network beyond loopback.
//   pnpm build && cargo build -p mini --no-default-features && node apps/agent/test/e2e/failed-steps.e2e.mjs
//   SHOT=/tmp/run.png also takes a picture of the last chat (CHROME or an installed Chrome).
import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { bootHost, root, sleep } from "./host-tools-lib.mjs";

const log = (...a) => console.log("[failed-steps]", ...a);
const APPS = ["agent", "platform", "notes", "files", "bills", "spending"];

let note = "";
/** What the scripted model does for each message: the calls, one a turn. `then` answers once they are made or no tools are offered. */
const JOBS = {
  "Read my passport note": { calls: () => [["notes__get__v1", { id: "n_guessed" }], ["notes__get__v1", { id: "n_guessed" }]], then: "There is no such note." },
  "Write down the grant letter": { calls: () => [["notes__create__v1", { text: "Grant letter", kind: "paper", pinned: "maybe" }]], then: "It needs another kind." },
  "Add milk to the reading note": { calls: () => [["notes__append__v1", { id: note, text: "milk" }], ["notes__append__v1", { id: note, text: "milk" }]], then: "You keep that note for reading only, so I did not change it." },
  "Keep trying the old note": { calls: () => Array.from({ length: 24 }, (_, i) => (i % 2 ? ["notes__search__v1", { query: `old ${i}` }] : ["notes__get__v1", { id: "n_old" }])), then: "I could not open the old note: there is no note with that id. Your other notes are unchanged." },
};
/** Per message: every tool answer the model read, and whether it was still offered tools. */
const heard = new Map();
const server = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "scripted" }] })); return; }
  let raw = "";
  for await (const c of req) raw += c;
  const body = JSON.parse(raw), messages = body.messages ?? [];
  const said = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((c) => c.text ?? "").join(""));
  const name = Object.keys(JOBS).find((k) => messages.some((m) => m.role === "user" && said(m).includes(k)));
  const job = JOBS[name];
  // A tool that was not loaded yet is loaded by naming it: that answer is no step of the job.
  const answers = messages.filter((m) => m.role === "tool").map(said), done = answers.filter((t) => !/was not loaded/.test(t));
  if (job) heard.set(name, done);
  const call = /no tool will run any more/.test(JSON.stringify(messages)) ? undefined : job?.calls()[done.length];
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (o) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
  if (call) send({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `c${answers.length}_${Date.now()}`, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] } }] });
  else send({ choices: [{ index: 0, delta: { role: "assistant", content: job?.then ?? "Nothing to do." } }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
  res.end("data: [DONE]\n\n");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

let h, browser, failed = 0;
const check = (ok, what, saw) => { if (!ok) failed++; log(ok ? "ok  " : "FAIL", what, ok ? "" : `\n      ${JSON.stringify(saw)}`); };
try {
  h = await bootHost({ name: "failed-steps", apps: APPS, log });
  await h.api("POST", "/models/providers", { id: "scripted", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, models: ["scripted"], default: true });
  const ws = await h.api("POST", "/local/workspaces", { name: "Errors", seedStarter: false });
  const context = { workspace: ws.id };
  await h.call("PUT", "/contexts/active", context);
  const invoke = (action, input) => h.call("POST", "/actions/invoke", { action, input, context, waitMs: 60_000 });
  const made = await invoke("notes.create.v1", { text: "Reading\nOnly to read" });
  note = made.body?.output?.id;
  await invoke("notes.update.v1", { id: note, agentAccess: "read" });
  const calls = async (action) => { const r = await h.call("GET", `/activity?limit=500`); const rows = Array.isArray(r.body) ? r.body : r.body?.entries ?? r.body?.activity ?? r.body?.items ?? []; return rows.filter((x) => x.action === action || x.target === action || x.subject === action).filter((x) => JSON.stringify(x.actor ?? "").includes("agent")).length; };
  /** Asks the Agent, and says yes to every change it wants, as a person would. `questions` is what that person was asked. */
  const questions = [];
  const ask = async (prompt) => {
    let over = false;
    const yes = (async () => {
      while (!over) {
        const r = await h.call("GET", "/requests?status=pending"), open = Array.isArray(r.body) ? r.body : r.body?.requests ?? [];
        for (const q of open) { questions.push(q.action); await h.call("POST", `/requests/${q.id}/decide`, { decision: "allow_once" }); }
        await sleep(100);
      }
    })();
    try { return (await invoke("agent.ask.v1", { prompt, mode: "full" })).body; } finally { over = true; await yes; }
  };

  await ask("Read my passport note");
  let told = heard.get("Read my passport note") ?? [];
  check(/Error \(not_found\): No note with id n_guessed\. .*look it up with notes__/.test(told[0] ?? ""), "an id that is not there: says so and where to look", told);
  check(/not sent again/.test(told[1] ?? ""), "the same call again is answered without the app", told);
  check((await calls("notes.get.v1")) === 1, "the app was asked once", await calls("notes.get.v1"));

  await ask("Write down the grant letter");
  told = heard.get("Write down the grant letter") ?? [];
  check(/Error \(invalid_input\)/.test(told[0] ?? "") && /kind must be one of "note", .*not "paper"/.test(told[0] ?? "") && /pinned must be a boolean/.test(told[0] ?? ""), "two wrong values: both named at once, each with what it takes", told);
  check(!questions.includes("notes.create.v1"), "and the person was not asked to allow what could not work", questions);

  await ask("Add milk to the reading note");
  told = heard.get("Add milk to the reading note") ?? [];
  check(/Denied \(forbidden\)/.test(told[0] ?? "") && /This is a refusal/.test(told[0] ?? ""), "a note kept for reading: a refusal, not a fault", told);
  check(/already refused/.test(told[1] ?? "") && questions.filter((q) => q === "notes.append.v1").length === 1, "it stays refused: neither Notes nor the person is asked again", { told, questions });
  check(!/milk/.test(JSON.stringify((await invoke("notes.get.v1", { id: note })).body)), "the note is as it was");

  const end = await ask("Keep trying the old note");
  told = heard.get("Keep trying the old note") ?? [];
  check(told.length <= 10, `what keeps failing between other steps ends after ${told.length} steps, not 24`, told.length);
  check(/could not open the old note/.test(JSON.stringify(end)) && /The same step/.test(JSON.stringify(end)), "and the person reads what did not work and why it stopped", end);

  if (process.env.SHOT) {
    const { chromium } = createRequire(join(root, "package.json"))("playwright-core");
    const { chromePath } = await import(join(root, "tools/chrome-path.mjs"));
    browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    await page.goto(h.host);
    await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 15_000 });
    const agent = () => page.frames().find((f) => f !== page.mainFrame() && f.url().includes("/apps/dev.mini.agent/"));
    if (!agent()) await page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Agent", exact: true }).click();
    for (let i = 0; i < 100 && !agent(); i++) await sleep(100);
    await agent().locator("#ag-input").fill("Keep trying the old note", { timeout: 15_000 });
    await page.keyboard.press("Enter");
    await agent().getByText("The same step").first().waitFor({ timeout: 30_000 });
    await sleep(800);
    await page.screenshot({ path: process.env.SHOT });
  }
} finally {
  await browser?.close();
  await h?.stop();
  if (h && !process.env.KEEP) rmSync(h.profile, { recursive: true, force: true });
  server.close();
}
log(failed ? `${failed} FAILED` : "PASS");
process.exitCode = failed ? 1 : 0;
