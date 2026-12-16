// Instinct-style memory on a real host with a REAL model: the same real Agent package, worker and storage as
// memory.e2e.mjs, but nothing about the model is scripted. The host's provider is a local OpenAI-compatible bridge to the
// logged-in Codex CLI (the adapter the harness evals already use), so the model decides for itself when to call
// agent.memory.remember.v1, what the tidy pass should change, and how to answer from what was saved.
//
// A real model does not answer the same way twice, so the checks are about outcomes (the facts are saved, the tidy's
// answer is accepted by the engine, a later chat knows the facts) and the run prints what the model actually did.
// It spends real tokens and needs `codex` signed in; it is not part of any default suite.
//
//   node tools/e2e/memory-live.e2e.mjs --binary target/debug/mini     (packages/.local/dev.mini.agent.minipkg packed)
//   HARNESS_EVAL_CODEX_MODEL / HARNESS_EVAL_CODEX_EFFORT pick the model and effort, as in the harness evals.
//   CHROME=<path> picks the browser. A real model takes minutes, and an installed Google Chrome can quit by itself
//   about 30 s after a headless launch (seen with 158 on macOS); Playwright's chromium-headless-shell stays up:
//   PLAYWRIGHT_BROWSERS_PATH=<dir> node node_modules/.pnpm/playwright-core@*/node_modules/playwright-core/cli.js install chromium-headless-shell
import { existsSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { check, done, setup, snap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const AGENT = "dev.mini.agent";
if (!existsSync(resolve(here, "../../packages/.local", `${AGENT}.minipkg`))) { console.log(`packages/.local/${AGENT}.minipkg is missing: run pnpm build`); process.exit(1); }
if (!process.argv.includes("--binary") && !process.env.MINI_E2E_BINARY) { console.log("needs --binary <mini>: memory is kept by the real host's storage"); process.exit(1); }
const { codexComplete, codexOnPath } = await import(pathToFileURL(resolve(here, "../../apps/agent/test/harness-eval/codex-model.ts")).href);
if (!codexOnPath()) { console.log("needs the codex CLI on PATH, signed in: it is the real model for this run"); process.exit(1); }
const MODEL = process.env.HARNESS_EVAL_CODEX_MODEL || "gpt-6-astra";

/** What the person tells the Agent, and a word from each fact that a saved note about it must still carry. */
const FACTS = [
  ["The staging server is called Orion", /orion/i],
  ["Orion staging lives in eu-west-1", /eu-west-1/i],
  ["I prefer short answers", /short/i],
  // The same thing said twice in different words, so a real tidy pass has something to merge. Five facts in
  // all: one task saves at most five notes on its own, and a sixth makes the model stop and ask the person.
  ["Priya Nair leads the billing team", /priya/i],
  ["The billing team's lead is Priya Nair", /priya/i],
];

const textOf = (m) => typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p.text ?? "").join("") : "";
const short = (v, n = 300) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > n ? `${s.slice(0, n)}…` : s; };

/**
 * An OpenAI-compatible endpoint whose every completion is one `codex exec` run. The request's system prompt,
 * conversation and tools go to the model as they came from the host; its text and tool calls go back as one streamed
 * reply. `seen.turns` keeps each exchange in order, for the checks and for the transcript printed at the end.
 */
async function startCodexBridge() {
  const seen = { turns: [] };
  const server = createHttpServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: MODEL }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const msgs = body.messages ?? [];
    const system = msgs.filter((m) => m.role === "system").map(textOf).join("\n");
    const tools = (body.tools ?? []).map((t) => ({ name: t.function?.name, description: t.function?.description, input_schema: t.function?.parameters })).filter((t) => t.name);
    const turn = { tidy: /^You tidy the notes/.test(system), user: textOf(msgs[msgs.map((m) => m.role).lastIndexOf("user")]), system, tools: tools.map((t) => t.name), text: "", calls: [], codexTokens: 0, done: false };
    seen.turns.push(turn);
    const started = Date.now();
    try {
      for await (const c of codexComplete({ system, messages: msgs.filter((m) => m.role !== "system"), tools })) {
        if (c.type === "text") turn.text += c.text;
        else if (c.type === "tool_use") turn.calls.push({ name: c.name, input: c.input });
        else if (c.type === "usage") turn.codexTokens += c.outputTokens;
      }
    } catch (e) {
      turn.error = String(e?.message ?? e);
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: `codex bridge: ${turn.error.slice(0, 500)}` } }));
      turn.done = true;
      return;
    }
    turn.ms = Date.now() - started;
    const id = `chatcmpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (turn.text) send({ choices: [{ index: 0, delta: { content: turn.text } }] });
    for (const [index, c] of turn.calls.entries()) send({ choices: [{ index: 0, delta: { tool_calls: [{ index, id: `call_${id}_${index}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } }] } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: turn.calls.length ? "tool_calls" : "stop" }] });
    // The CLI reports one total that includes its own overhead (kept as `codexTokens`); the host is told the size of
    // what it sent and got back, estimated at four characters a token, so its budgets see this chat and not the CLI.
    send({ choices: [], usage: { prompt_tokens: Math.ceil(raw.length / 4), completion_tokens: Math.ceil((turn.text.length + JSON.stringify(turn.calls).length) / 4) } });
    res.end("data: [DONE]\n\n");
    turn.done = true;
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { seen, port: server.address().port, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }) };
}

const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await pause(200); }
};

const { host, open, errors, close } = await setup();
const model = await startCodexBridge();
const call = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
};

// The person in Requests, as in memory.e2e.mjs: the host holds each note change until someone allows it, and asks a
// second time when the note goes to the person's own store. Only the Agent's memory is allowed; anything else the
// model tries to do stays waiting, and the stalled run's error says so.
const approved = [];
let approving = true;
const approver = (async () => {
  while (approving) {
    try {
      const pending = await call("GET", "/api/v1/requests?status=pending");
      for (const r of pending ?? []) {
        if (r.appId !== AGENT) continue;
        const memory = r.kind === "action" && String(r.action).startsWith("agent.memory.");
        const store = r.kind === "capability" && r.capability === "storage.person";
        if (!memory && !store) continue;
        await call("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
        if (memory) approved.push(r.action);
      }
    } catch { /* the host may be between requests or closing: try again */ }
    await pause(150);
  }
})();

/** Send one plain message and wait until the model's run for it has finished. Returns the run's turns and its answer. */
const say = async (f, text, ms = 300000) => {
  const from = model.seen.turns.length;
  await f.locator("#ag-input").fill(text);
  await f.locator("#ag-input").press("Enter");
  const mine = () => model.seen.turns.slice(from).filter((t) => !t.tidy && t.user.includes(text));
  const last = await waitFor(`the run of "${text.slice(0, 60)}"`, () => {
    const failed = model.seen.turns.slice(from).find((t) => t.error);
    if (failed) throw new Error(`the model call failed: ${failed.error}`);
    return mine().find((t) => t.done && !t.calls.length);
  }, ms).catch(async (e) => {
    // What the chat shows when a run stalls says why (a card waiting for an answer, an error), which a timeout does not.
    const shown = ((await f.locator("#app").textContent().catch((x) => `(unreadable: ${x.message})`)) ?? "").replace(/\s+/g, " ").slice(-700);
    const waiting = await call("GET", "/api/v1/requests?status=pending").catch((x) => `(unreadable: ${x.message})`);
    throw new Error(`${e.message}; the chat shows: ${shown}; waiting in Requests: ${short(waiting, 900)}; model calls so far: ${short(mine().map((t) => t.calls), 600)}`);
  });
  await waitFor("the composer to be free again", async () => (await f.locator('button.send[aria-label="Send"]').count()) > 0);
  const turns = mine();
  return { turns, text: last.text, calls: turns.flatMap((t) => t.calls) };
};
const named = (calls, op) => calls.filter((c) => new RegExp(`^agent_+memory_+${op}_+v1$`).test(c.name));
const sheetOf = (f) => f.getByRole("dialog", { name: "Agent memory" });
const openSheet = async (f) => {
  if (await sheetOf(f).count()) { await sheetOf(f).getByRole("button", { name: "Close", exact: true }).click(); await waitFor("the sheet to close", async () => !(await sheetOf(f).count())); }
  // Memory is a row of the header's More menu.
  await f.getByRole("button", { name: "More", exact: true }).first().click();
  await f.getByRole("menuitem", { name: "Memory", exact: true }).click();
  await sheetOf(f).waitFor();
  await waitFor("the sheet to load", async () => !(await sheetOf(f).locator(".spinner, [role=progressbar]").count()));
  return sheetOf(f);
};
const tab = (sheet, name) => sheet.getByRole("tab", { name });
const remembered = async (sheet) => { await tab(sheet, /^Remembered/).click(); return sheet.locator(".mem-text").allTextContents(); };
const history = async (sheet) => { await tab(sheet, /History/).click(); return sheet.locator('ul[aria-label="Memory history"] > li').allTextContents(); };
const newChat = async (f) => {
  if (await sheetOf(f).count()) await sheetOf(f).getByRole("button", { name: "Close", exact: true }).click();
  await f.getByRole("button", { name: "New chat", exact: true }).first().click();
};

// A real model may pass a tool an argument the action refuses (`invalid_input`, HTTP 400, a console error in Chrome).
// That is the model's mistake and the product's correct answer; any other failed request is not expected.
const refusals = [];
const watchRefusals = (pg) => pg.on("response", async (r) => {
  if (r.status() < 400) return;
  const body = await r.text().catch(() => "");
  refusals.push({ expected: r.status() === 400 && /\/api\/v1\/cap\/actions\.invoke\/invoke$/.test(r.url()) && /"code":"invalid_input"/.test(body), status: r.status(), url: r.url(), body: body.slice(0, 300) });
});

const report = [];
let a;
try {
  await host.install(AGENT);
  await call("POST", "/api/v1/models/providers", { id: "codex", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: [MODEL], default: true });
  a = await open(AGENT, { h: 860, onPage: watchRefusals });
  await a.frame.locator("#ag-input").waitFor();

  await check("told a few facts in plain words, the real model saves them as notes", async () => {
    const run = await say(a.frame, `Please remember each of these as its own note, for later chats: ${FACTS.map(([f], i) => `(${i + 1}) ${f}`).join("; ")}.`);
    const saves = named(run.calls, "remember");
    report.push(`save: ${run.turns.length} model call(s), ${saves.length} remember call(s): ${short(saves.map((c) => c.input), 700)}`, `save answer: ${short(run.text)}`);
    assert(run.turns[0].tools.some((n) => /^agent_+memory_+files_+v1$/.test(n)), `the files action is not offered to the model: ${run.turns[0].tools.join(", ")}`);
    assert(saves.length >= 1, `the model made no remember call: ${short(run.calls)}`);
    assert(approved.length >= saves.length, `saves did not go through Requests: ${approved.length} allowed for ${saves.length} calls`);
    const texts = await remembered(await openSheet(a.frame));
    report.push(`notes after the save: ${short(texts, 700)}`);
    for (const [fact, word] of FACTS) assert(texts.some((t) => word.test(t)), `no saved note carries "${fact}": ${JSON.stringify(texts)}`);
    await snap(a.page, "memory-live-remembered");
  });

  let tidy;
  await check("the day's tidy runs by itself after that task, and the real model's answer is one the engine can read", async () => {
    tidy = await waitFor("the tidy pass to ask the model and get its answer", () => model.seen.turns.find((t) => t.tidy && t.done), 150000);
    assert(!tidy.error, `the tidy's model call failed: ${tidy.error}`);
    assert(!tidy.tools.length, `the tidy pass offered the model tools: ${tidy.tools.join(", ")}`);
    let plan;
    try { plan = JSON.parse(tidy.text.slice(tidy.text.indexOf("{"), tidy.text.lastIndexOf("}") + 1)); } catch { /* reported below */ }
    assert(plan && Array.isArray(plan.ops), `the tidy's answer is not the object the prompt asks for: ${short(tidy.text, 600)}`);
    report.push(`tidy (automatic, ${tidy.ms} ms): ${plan.ops.length} change(s) proposed: ${short(plan.ops, 900)}`, `tidy pages: ${short(plan.pages ?? {}, 500)}`);
    tidy.plan = plan;
  });

  await check("the Memory sheet shows what the tidy did: notes still carry the facts, History lists the saves and any tidy", async () => {
    // The pass applies after the model answers; a tidy with changes shows as a commit, one without leaves none.
    await pause(1500);
    const sheet = await openSheet(a.frame);
    const texts = await remembered(sheet);
    const commits = await history(sheet);
    const tidied = commits.filter((t) => /Tidy/.test(t));
    report.push(`notes after the tidy: ${short(texts, 700)}`, `history: ${commits.length} commit(s), ${tidied.length} by the tidy: ${short(commits.map((t) => t.replace(/\s+/g, " ").slice(0, 90)), 700)}`);
    assert(commits.length >= 1, "History is empty after the saves");
    // Merging and rewording keep a note's facts (the engine drops a change that brings in or loses words); only a
    // retire may take one out of the list, and then the fact is under Faded, not gone.
    const retired = tidy?.plan?.ops.some((o) => o.op === "retire");
    for (const [fact, word] of FACTS.slice(0, 2)) assert(retired || texts.some((t) => word.test(t)), `after the tidy no note carries "${fact}": ${JSON.stringify(texts)}`);
    await snap(a.page, "memory-live-history");
  });

  await check("Tidy now runs a second real pass and reports how it ended", async () => {
    const sheet = await openSheet(a.frame);
    await tab(sheet, /History/).click();
    const before = model.seen.turns.filter((t) => t.tidy).length;
    await sheet.getByRole("button", { name: "Tidy now" }).click();
    const pass = await waitFor("the second pass to get the model's answer", () => { const t = model.seen.turns.filter((x) => x.tidy)[before]; return t?.done && t; }, 150000);
    assert(!pass.error, `the second tidy's model call failed: ${pass.error}`);
    const notice = await waitFor("the sheet to say how the tidy ended", async () => { const t = (await sheet.locator('.mini-banner-text[aria-live="polite"]').allTextContents()).join(" "); return /Tidied|did not finish|Nothing to tidy|already running/.test(t) && t; }, 30000);
    report.push(`tidy now (${pass.ms} ms): the model answered ${short(pass.text, 400)}`, `tidy now notice: ${notice.replace(/\s+/g, " ").trim()}`);
    assert(/Tidied/.test(notice), `the tidy did not finish cleanly: ${notice}`);
  });

  await check("the notes are there as files, and a tidy commit (when the model made one) can be taken back", async () => {
    const sheet = await openSheet(a.frame);
    await tab(sheet, /Files/).click();
    const paths = await sheet.locator('ul[aria-label="Memory files"] .mem-path').allTextContents();
    report.push(`files: ${short(paths, 600)}`);
    assert(paths.includes("README.md"), `no README.md among the files: ${JSON.stringify(paths)}`);
    assert(paths.some((p) => /^(knowledge|entities|profile|timeline)/.test(p)), `no note files in the tree: ${JSON.stringify(paths)}`);
    const commits = await history(sheet);
    const undo = sheet.getByRole("button", { name: "Undo this tidy" });
    if (!(await undo.count())) { report.push("undo: no tidy commit to take back (the model's passes changed nothing)"); return; }
    await undo.first().click();
    const notice = await waitFor("the undo to report", async () => { const t = (await sheet.locator('.mini-banner-text[aria-live="polite"]').allTextContents()).join(" "); return /Took back|Nothing left/.test(t) && t; }, 20000);
    const after = await remembered(sheet);
    report.push(`undo (of ${commits.filter((t) => /Tidy/.test(t)).length} tidy commit(s)): ${notice.replace(/\s+/g, " ").trim()}`, `notes after the undo: ${short(after, 700)}`);
    for (const [fact, word] of FACTS.slice(0, 2)) assert(after.some((t) => word.test(t)), `after the undo no note carries "${fact}": ${JSON.stringify(after)}`);
    await snap(a.page, "memory-live-undone");
  });

  await check("a new chat answers from what was saved", async () => {
    await newChat(a.frame);
    const run = await say(a.frame, "What is our staging server called, and which region does it live in? Answer in one short sentence.");
    report.push(`recall: ${run.turns.length} model call(s), tools used: ${run.calls.map((c) => c.name).join(", ") || "none (answered from the notes in its prompt)"}`, `recall answer: ${short(run.text)}`);
    assert(/orion/i.test(run.text) && /eu-west-1/i.test(run.text), `the answer does not carry the saved facts: ${run.text}`);
    assert(/Orion/.test(run.turns[0].system), "the new chat's prompt does not carry the saved notes");
  });

  await check("asked to look through its memory files, the model uses the files action and reports what is there", async () => {
    await newChat(a.frame);
    const run = await say(a.frame, "Use your memory files tool to list your memory files, then tell me in one sentence how many files there are and name one of them.");
    const used = named(run.calls, "files");
    report.push(`files tool: ${short(used.map((c) => c.input), 300)}`, `files answer: ${short(run.text)}`);
    assert(used.length >= 1, `the model did not call the files action: ${short(run.calls)}`);
    assert(/\.md\b/.test(run.text), `the answer names no file: ${run.text}`);
  });

  await check("everything is still there when the app is opened again", async () => {
    const b = await open(AGENT, { h: 860, fresh: true });
    await b.frame.locator("#ag-input").waitFor();
    const sheet = await openSheet(b.frame);
    const texts = await remembered(sheet);
    for (const [fact, word] of FACTS.slice(0, 2)) assert(texts.some((t) => word.test(t)), `"${fact}" is gone after reopening: ${JSON.stringify(texts)}`);
    assert((await history(sheet)).length >= 1, "the history did not survive reopening");
    await snap(b.page, "memory-live-reopened");
  });
} catch (e) {
  await check("the run reached its end", async () => { throw e; });
} finally {
  approving = false;
  await approver;
  await model.close();
  await close();
}
await pause(200);
const turns = model.seen.turns;
console.log(`\nWhat the real model (${MODEL}, through the Codex CLI) did: ${turns.length} calls, ${turns.filter((t) => t.tidy).length} of them tidy passes, ${turns.reduce((n, t) => n + t.codexTokens, 0)} tokens as the CLI counts them\n  ${report.join("\n  ")}`);
const unexpected = refusals.filter((r) => !r.expected);
if (unexpected.length) console.log(`unexpected failed requests:\n  ${unexpected.map((r) => `${r.status} ${r.url} ${r.body}`).join("\n  ")}`);
const refused = refusals.filter((r) => r.expected);
if (refused.length) console.log(`  note: ${refused.length} tool call(s) by the model were refused as invalid input: ${short(refused.map((r) => r.body), 500)}`);
done(unexpected.length ? errors : errors.filter((e) => !/Failed to load resource: the server responded with a status of 400/.test(e)));
