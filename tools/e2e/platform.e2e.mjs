// End-to-end check of Platform tools (dev.mini.platform) against the real host: the real packed worker, the host's own
// capabilities (net.fetch, host.process, host.git, storage.kv, notify, model, condense, activity.read, schedule), called
// the way an outside agent calls them (the command-line token with x-mini-as-agent, as `mini call --as-agent` does) and
// through `mini mcp` on stdio. No browser. A request for approval is decided the way the shell's Requests view decides it.
//
//   node tools/e2e/platform.e2e.mjs --binary target/debug/mini [--packages DIR]
//
// --packages (or MINI_E2E_PACKAGES): the folder holding dev.mini.platform.minipkg; packages/.local when left out.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { check, done, startRealHost } from "./lib.mjs";

const APP = "dev.mini.platform";
const AGENT_NAME = "Platform e2e";
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const binary = arg("binary") ?? process.env.MINI_E2E_BINARY;
if (!binary) { console.error("platform.e2e needs the real host: pass --binary target/debug/mini"); process.exit(2); }
const packages = arg("packages") ?? process.env.MINI_E2E_PACKAGES;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** What one started host offers a check: calls as the person (shell token) and as an outside agent (command-line token). */
function clients(host) {
  const profile = join(dirname(host.workspace), "profile");
  const runtime = JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8"));
  const cliToken = runtime.cliToken ?? runtime.cli_token;
  assert.ok(cliToken, "runtime.json has no command-line token");
  const request = async (headers, method, path, body) => {
    const r = await fetch(host.url + path, { method, headers: { ...headers, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json };
  };
  const person = (method, path, body) => request({ Authorization: `Bearer ${host.shellToken}` }, method, path, body);
  /** One capability call with the app's own token, as its view or worker makes it: how the host itself sees the app's state. */
  const asApp = async (capability, op, args) => {
    const token = (await person("POST", `/api/v1/apps/${APP}/token`)).json.token;
    return request({ Authorization: `Bearer ${token}` }, "POST", `/api/v1/cap/${capability}/${op}`, args);
  };
  /** Requests the person allowed, as `action` ids, in order. */
  const approved = [];
  let approving = true;
  const approver = (async () => {
    while (approving) {
      const pending = await person("GET", "/api/v1/requests?status=pending").catch(() => null);
      const list = Array.isArray(pending?.json) ? pending.json : pending?.json?.requests ?? [];
      for (const r of list) {
        const decided = await person("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
        if (decided.status === 200) approved.push(r.action ?? r.capability ?? r.id);
      }
      await sleep(120);
    }
  })();
  /** Invoke as the outside agent. Resolves to the host's answer: { status: "ok", output } | { status: "denied", error } | { status: "pending" }. */
  const agent = async (action, input = {}) => {
    const r = await request({ Authorization: `Bearer ${cliToken}`, "x-mini-as-agent": AGENT_NAME }, "POST", "/api/v1/actions/invoke", { action, input, waitMs: 20000 });
    return r.json?.status ? r.json : { status: "http", http: r.status, error: r.json?.error ?? r.json };
  };
  /** The output of a call that must succeed. */
  const out = async (action, input) => {
    const r = await agent(action, input);
    assert.equal(r.status, "ok", `${action}: ${JSON.stringify(r).slice(0, 600)}`);
    return r.output;
  };
  /** The error of a call that must be refused. */
  const refusal = async (action, input) => {
    const r = await agent(action, input);
    assert.notEqual(r.status, "ok", `${action} should have been refused: ${JSON.stringify(r).slice(0, 400)}`);
    assert.ok(r.error?.message, `${action}: a refusal with no message: ${JSON.stringify(r).slice(0, 400)}`);
    return r.error;
  };
  return { profile, person, asApp, agent, out, refusal, approved, stop: async () => { approving = false; await approver; } };
}

/** `mini mcp` on stdio for one profile: newline-delimited JSON-RPC. */
function mcpClient(profile) {
  const proc = spawn(binary, ["mcp", "--profile", profile, "--name", AGENT_NAME], { stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "", stderr = "", next = 1;
  const waiting = new Map();
  proc.stderr.on("data", (d) => { stderr += d; });
  proc.stdout.on("data", (d) => {
    buffer += d;
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      const resolveCall = waiting.get(message.id);
      if (resolveCall) { waiting.delete(message.id); resolveCall(message); }
    }
  });
  const call = (method, params) => new Promise((ok, no) => {
    const id = next++;
    const timer = setTimeout(() => { waiting.delete(id); no(new Error(`mini mcp did not answer ${method} in 30 s. stderr: ${stderr.slice(-400)}`)); }, 30000);
    waiting.set(id, (message) => { clearTimeout(timer); ok(message); });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const start = async () => {
    const hello = await call("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "platform-e2e", version: "1" } });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    return hello;
  };
  /** A new agent name is the person's to allow (Requests) before it sees anything: call until that has happened. */
  const whenAllowed = async (name, args) => {
    for (const deadline = Date.now() + 20000; ;) {
      const result = (await call("tools/call", { name, arguments: args })).result;
      const said = result.content?.map((c) => c.text).join(" ") ?? "";
      if (!/^Approve .* in Mini \(Requests\) first/.test(said) || Date.now() > deadline) return { result, said };
      await sleep(250);
    }
  };
  const close = () => new Promise((ok) => { proc.once("exit", ok); proc.stdin.end(); setTimeout(() => proc.kill("SIGKILL"), 8000).unref(); });
  return { call, start, whenAllowed, close };
}

/** A local model with one fixed answer (OpenAI-compatible, streamed), so nothing here reaches a real provider. */
const MODEL_ANSWER = "The short version.";
async function startMockModel() {
  const prompts = [];
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    prompts.push(JSON.stringify(body.messages ?? []));
    if (body.stream === false) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "c1", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: MODEL_ANSWER }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 3 } })); return; }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o) => res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    send({ choices: [{ index: 0, delta: { content: MODEL_ANSWER } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 3 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { prompts, port: server.address().port, close: () => new Promise((ok) => server.close(ok)) };
}

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "init.defaultBranch=main", ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });

const host = await startRealHost(binary, packages ? resolve(packages) : undefined);
const t = clients(host);
// A local web server: a loopback address is a private one, which the wildcard host rule must refuse.
let localHits = 0;
const local = http.createServer((_req, res) => { localHits++; res.writeHead(200, { "content-type": "text/plain" }); res.end("local"); });
await new Promise((ok) => local.listen(0, "127.0.0.1", ok));
const model = await startMockModel();
const LONG_TEXT = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
let second;
try {
  // The workspace folder is a git repository with one commit. The host's git runs with a scrubbed environment, so the
  // identity for the commit lives in the repository's own config.
  git(host.workspace, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "E2E"], ["user.email", "e2e@example.com"], ["commit.gpgsign", "false"]]) git(host.workspace, "config", k, v);
  writeFileSync(join(host.workspace, "a.txt"), "one\n");
  git(host.workspace, "add", "a.txt");
  git(host.workspace, "commit", "-q", "-m", "first");
  await host.install(APP);

  await check("the installed app lists its actions for an agent, with their side effects", async () => {
    const r = await t.person("GET", "/api/v1/actions");
    assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
    const actions = (Array.isArray(r.json) ? r.json : r.json.actions).filter((a) => a.appId === APP);
    const effect = Object.fromEntries(actions.map((a) => [a.id, a.sideEffect]));
    assert.equal(effect["platform.guide.v1"], "none");
    for (const id of ["platform.command.run.v1", "platform.command.online.v1", "platform.command.outside.v1"]) assert.equal(effect[id], "destructive", id);
    assert.equal(effect["platform.web.fetch.v1"], "external");
    assert.equal(effect["platform.text.shorten.v1"], "external");
    assert.ok(actions.length >= 20, `only ${actions.length} actions`);
  });

  await check("guide: every capability, one by id, and an unknown id is refused with the valid ids", async () => {
    const all = await t.out("platform.guide.v1", {});
    assert.ok(all.capabilities.length > 20, `only ${all.capabilities.length} capabilities`);
    const one = await t.out("platform.guide.v1", { capability: "net.fetch" });
    assert.equal(one.capabilities.length, 1);
    assert.ok(one.capabilities[0].tools.includes("platform.web.fetch.v1"));
    const e = await t.refusal("platform.guide.v1", { capability: "nope" });
    assert.equal(e.code, "invalid_input");
    assert.match(e.message, /There is no capability nope.*net\.fetch/);
  });

  await check("store: set, get, list and delete a value, which lands under the app's own agent: keys", async () => {
    assert.deepEqual(await t.out("platform.store.set.v1", { key: "e2e/cursor", value: { n: 7, seen: ["a"] } }), { saved: true });
    assert.deepEqual(await t.out("platform.store.get.v1", { key: "e2e/cursor" }), { key: "e2e/cursor", value: { n: 7, seen: ["a"] }, found: true });
    await t.out("platform.store.set.v1", { key: "other", value: 1 });
    assert.deepEqual((await t.out("platform.store.list.v1", { prefix: "e2e/" })).keys, ["e2e/cursor"]);
    assert.deepEqual((await t.out("platform.store.list.v1", {})).keys.sort(), ["e2e/cursor", "other"]);
    assert.deepEqual(await t.out("platform.store.delete.v1", { key: "e2e/cursor" }), { deleted: true });
    assert.deepEqual(await t.out("platform.store.get.v1", { key: "e2e/cursor" }), { key: "e2e/cursor", value: null, found: false });
    const e = await t.refusal("platform.store.set.v1", { key: "big", value: "x".repeat(100_001) });
    assert.match(e.message, /100000/);
  });

  await check("git: status, diff, log and a commit on the workspace's repository", async () => {
    writeFileSync(join(host.workspace, "a.txt"), "one\ntwo\n");
    writeFileSync(join(host.workspace, "new.txt"), "fresh\n");
    const status = await t.out("platform.git.status.v1", {});
    assert.equal(status.branch, "main", JSON.stringify(status).slice(0, 300));
    assert.deepEqual(status.files.map((f) => f.path).sort(), ["a.txt", "new.txt"]);
    const diff = await t.out("platform.git.diff.v1", { paths: ["a.txt"] });
    assert.match(diff.patch, /^\+two$/m);
    assert.equal(diff.truncated, false);
    assert.equal(diff.files[0].path, "a.txt");
    const stat = await t.out("platform.git.diff.v1", { stat: true });
    assert.ok(!stat.patch, "stat must carry no patch");
    assert.equal((await t.out("platform.git.log.v1", { limit: 5 })).commits[0].subject, "first");
    const made = await t.out("platform.git.commit.v1", { message: "Add two", paths: ["a.txt"] });
    assert.equal(made.commit.subject, "Add two", JSON.stringify(made).slice(0, 300));
    assert.match(git(host.workspace, "log", "--format=%s"), /^Add two\nfirst\n$/);
    // new.txt was not named, so it stays untracked.
    assert.deepEqual((await t.out("platform.git.status.v1", {})).files.map((f) => f.path), ["new.txt"]);
    assert.match(await t.out("platform.git.diff.v1", { staged: true }).then((d) => d.patch), /^$/);
  });

  await check("command run: git --version runs in the workspace; a program off the list, npx and find are refused", async () => {
    const before = t.approved.length;
    const r = await t.out("platform.command.run.v1", { command: "git", args: ["--version"] });
    assert.equal(r.code, 0, JSON.stringify(r));
    assert.match(r.stdout, /^git version \d/);
    assert.equal(r.timedOut, false);
    console.log(`       approvals asked for the run: ${JSON.stringify(t.approved.slice(before))}`);
    const where = await t.out("platform.command.run.v1", { command: "ls", args: [] });
    assert.match(where.stdout, /a\.txt/);
    for (const command of ["curl", "sh", "npx", "find"]) {
      const e = await t.refusal("platform.command.run.v1", { command, args: [] });
      assert.equal(e.code, "invalid_input", `${command}: ${JSON.stringify(e)}`);
    }
    // A program that ends itself late is stopped at the timeout, and that is a normal result.
    const slow = await t.out("platform.command.run.v1", { command: "node", args: ["-e", "setTimeout(() => {}, 20000)"], timeoutMs: 400 });
    assert.equal(slow.timedOut, true, JSON.stringify(slow));
  });

  await check("notify shows a toast, and long text is refused", async () => {
    assert.deepEqual(await t.out("platform.notify.v1", { text: "The e2e run finished." }), { shown: true });
    assert.equal((await t.refusal("platform.notify.v1", { text: "x".repeat(301) })).code, "invalid_input");
  });

  await check("activity: the agent's own calls are in the log it reads", async () => {
    const { items } = await t.out("platform.activity.recent.v1", { limit: 50 });
    assert.ok(items.length > 3, `only ${items.length} entries`);
    const text = JSON.stringify(items);
    assert.match(text, /platform\.store\.set\.v1/);
    assert.match(text, new RegExp(AGENT_NAME));
  });

  await check("command run is held to the workspace folder, or refused; only the outside command reaches past it", async () => {
    const profile = join(dirname(host.workspace), "profile"), secret = join(profile, "runtime.json");
    const peek = { command: "cat", args: [secret] };
    if (process.platform !== "linux" && process.platform !== "darwin") {
      const e = await t.refusal("platform.command.run.v1", peek);
      assert.match(e.message, /cannot limit what a command reaches/);
      return;
    }
    const held = await t.out("platform.command.run.v1", peek);
    assert.notEqual(held.code, 0, "a held-in command read Mini's own files");
    assert.equal(held.stdout, "");
    const call = `fetch(${JSON.stringify(host.url)}).then(() => console.log("reached"), () => console.log("held"))`;
    assert.equal((await t.out("platform.command.run.v1", { command: "node", args: ["-e", call] })).stdout.trim(), "held");
    assert.equal((await t.out("platform.command.outside.v1", { command: "node", args: ["-e", call] })).stdout.trim(), "reached");
    assert.equal((await t.out("platform.command.outside.v1", peek)).code, 0);
    assert.ok(t.approved.includes("platform.command.outside.v1"), "reaching further was not asked about");
  });

  await check("reminders: set, list (a real schedule entry), fire by hand, remove", async () => {
    const made = await t.out("platform.reminder.set.v1", { id: "water", text: "Drink water", every: "30m" });
    assert.equal(made.id, "water");
    assert.equal(made.text, "Drink water");
    assert.ok(made.when, `no schedule sentence: ${JSON.stringify(made)}`);
    assert.ok(made.nextAt > Date.now(), `nextAt is not in the future: ${JSON.stringify(made)}`);
    const daily = await t.out("platform.reminder.set.v1", { id: "standup", text: "Stand up", daily: "09:00", tzOffsetMinutes: 330 });
    assert.ok(daily.nextAt > Date.now());
    const { reminders } = await t.out("platform.reminder.list.v1", {});
    assert.deepEqual(reminders.map((r) => [r.id, r.text]).sort(), [["standup", "Stand up"], ["water", "Drink water"]]);
    // The entry is a schedule of this app's own fire action, as the host keeps it.
    const schedules = await t.asApp("schedule", "list", {});
    assert.equal(schedules.status, 200, JSON.stringify(schedules.json).slice(0, 300));
    const entry = schedules.json.schedules.find((x) => x.id === "reminder-water");
    assert.equal(entry?.action, "platform.reminder.fire.v1", JSON.stringify(schedules.json).slice(0, 400));
    assert.deepEqual(entry.input, { id: "water" });
    assert.equal(entry.enabled, true);
    assert.deepEqual(await t.out("platform.reminder.fire.v1", { id: "water" }), { shown: true });
    // Fired for a reminder that does not exist, it shows nothing: calling it directly gives an agent nothing new.
    assert.deepEqual(await t.out("platform.reminder.fire.v1", { id: "nobody" }), { shown: false });
    const gone = await t.out("platform.reminder.remove.v1", { id: "water" });
    assert.deepEqual([gone.removed, gone.undo?.action], [true, "platform.reminder.restore.v1"]);
    assert.deepEqual(await t.out("platform.reminder.remove.v1", { id: "water" }), { removed: false });
    assert.deepEqual((await t.out("platform.reminder.list.v1", {})).reminders.map((r) => r.id), ["standup"]);
    await t.out("platform.reminder.remove.v1", { id: "standup" });
    assert.equal((await t.refusal("platform.reminder.set.v1", { text: "x" })).code, "invalid_input");
  });

  await check("launcher: a command an agent makes says so, the person's yes is kept, a change is all or nothing, and open runs nothing", async () => {
    const command = { id: "plan", title: "Plan my day", do: "ask", prompt: "Plan my day. {input}" };
    const { settings } = await t.out("platform.launcher.update.v1", { changes: [{ do: "command", command }, { do: "alias", row: "own:plan", alias: "PD" }, { do: "pin", row: "own:plan" }] });
    assert.deepEqual(settings, { aliases: { "own:plan": "pd" }, hidden: [], shown: [], pins: ["own:plan"], commands: [{ ...command, madeBy: { kind: "agent", name: AGENT_NAME } }] });
    assert.deepEqual((await t.out("platform.launcher.get.v1", {})).settings, settings);
    // The person agreed to it in the shell: the whole setting is written without the mark.
    const yes = await t.person("PUT", "/api/v1/settings", { launcher: { ...settings, commands: [command] } });
    assert.equal(yes.status, 200, JSON.stringify(yes.json).slice(0, 300));
    const e = await t.refusal("platform.launcher.update.v1", { changes: [{ do: "remove", id: "plan" }, { do: "pin", row: "nowhere" }] });
    assert.match(e.message, /Change 2: row must be/);
    assert.deepEqual((await t.out("platform.launcher.get.v1", {})).settings.commands, [command]);
    assert.deepEqual(await t.out("platform.launcher.open.v1", { row: "own:plan" }), { shown: true });
    assert.deepEqual(await t.out("platform.launcher.show.v1", { title: "Two ways", items: [{ title: "Plan", command: { do: "ask", prompt: "Plan" } }, { title: "Copy", command: { do: "copy", text: "x" } }] }), { shown: true });
    assert.deepEqual((await t.out("platform.launcher.update.v1", { changes: [{ do: "remove", id: "plan" }] })).settings, { aliases: {}, hidden: [], shown: [], pins: [], commands: [] });
  });

  await check("settings: dark mode and Do Not Disturb change for the person when asked, each names its way back, and nothing else can be reached", async () => {
    const was = (await t.out("platform.settings.get.v1", {})).settings;
    const r = await t.out("platform.settings.set.v1", { theme: "dark", doNotDisturb: { on: true, minutes: 60 } });
    assert.deepEqual([r.changed, r.settings.theme, r.settings.doNotDisturb.on], [["Theme", "Do Not Disturb"], "dark", true]);
    const kept = (await t.person("GET", "/api/v1/settings")).json;
    assert.deepEqual([kept.appearance, kept["dnd.enabled"], kept["dnd.until"] > Date.now()], ["dark", false, true]);
    assert.equal((await t.refusal("platform.settings.set.v1", { doNotDisturb: { on: true } })).code, "invalid_input");
    assert.equal((await t.refusal("platform.settings.set.v1", { "agent.mode": "full" })).code, "invalid_input");
    assert.deepEqual((await t.out(r.undo.action, r.undo.input)).settings, was);
  });

  await check("models: with none set up the list is empty and asking says so in plain words (skipped where this machine has its own)", async () => {
    const list = await t.out("platform.model.list.v1", {});
    assert.ok(Array.isArray(list.models), JSON.stringify(list).slice(0, 300));
    // The host finds agent programs installed on this machine (Claude Code, Codex) and offers them as models. Where it
    // found one there is no "none set up" to check, and asking would reach a real model, so that part is skipped.
    if (list.models.length) { console.log(`       skipped: this machine already offers ${list.models.length} models (${[...new Set(list.models.map((m) => m.kind))].join(", ")})`); return; }
    const e = await t.refusal("platform.model.ask.v1", { prompt: "Say hi." });
    console.log(`       model.ask with no model: ${e.code}: ${e.message}`);
    assert.doesNotMatch(e.message, /undefined|\[object|TypeError/);
    assert.match(e.message, /model|provider/i);
    const short = await t.refusal("platform.text.shorten.v1", { text: LONG_TEXT });
    console.log(`       shorten with no model: ${short.code}: ${short.message}`);
    assert.doesNotMatch(short.message, /undefined|\[object|TypeError/);
  });

  await check("models: a model the person set up is listed, answers a prompt, and shortens a long text", async () => {
    const added = await t.person("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-1"], default: true });
    assert.ok(added.status < 300, JSON.stringify(added.json).slice(0, 300));
    const list = await t.out("platform.model.list.v1", {});
    const mock = list.models.find((m) => m.id === "mock-1");
    assert.ok(mock, JSON.stringify(list.models).slice(0, 400));
    assert.equal(mock.default, true, "the mock is not the default model, so the next calls would reach another one");
    assert.deepEqual(await t.out("platform.model.ask.v1", { prompt: "Say the short version.", system: "Be brief.", model: "mock-1" }), { answer: MODEL_ANSWER });
    assert.match(model.prompts.at(-1), /Say the short version\./);
    const before = model.prompts.length;
    const r = await t.out("platform.text.shorten.v1", { text: LONG_TEXT, kind: "article" });
    assert.equal(model.prompts.length, before + 1, "shorten did not reach the person's default model");
    assert.deepEqual(r, { text: MODEL_ANSWER, level: "short", words: 3, sourceWords: 300, unchanged: false });
  });

  await check("shorten: a text that is already short comes back unchanged, with no model call", async () => {
    const before = model.prompts.length;
    const r = await t.out("platform.text.shorten.v1", { text: "Already short enough.", level: "line" });
    assert.deepEqual(r, { text: "Already short enough.", level: "line", words: 3, sourceWords: 3, unchanged: true });
    assert.equal(model.prompts.length, before);
    assert.equal((await t.refusal("platform.text.shorten.v1", { text: "x", level: "tiny" })).code, "invalid_input");
  });

  await check("web fetch: a loopback address is refused and never reached; other schemes are refused", async () => {
    const e = await t.refusal("platform.web.fetch.v1", { url: `http://127.0.0.1:${local.address().port}/x` });
    console.log(`       loopback: ${e.code}: ${e.message}`);
    assert.equal(localHits, 0, "the loopback server was reached");
    const named = await t.refusal("platform.web.fetch.v1", { url: `http://localhost:${local.address().port}/x` });
    assert.equal(localHits, 0, `localhost was reached: ${named.message}`);
    assert.equal((await t.refusal("platform.web.fetch.v1", { url: "file:///etc/passwd" })).code, "invalid_input");
  });

  await check("web fetch: one real GET to a public address (skipped when this machine has no way out)", async () => {
    const r = await t.agent("platform.web.fetch.v1", { url: "https://registry.npmjs.org/-/ping" });
    if (r.status !== "ok") { console.log(`       skipped, no network: ${r.error?.code}: ${String(r.error?.message).slice(0, 160)}`); return; }
    assert.equal(r.output.status, 200, JSON.stringify(r.output).slice(0, 300));
    assert.equal(r.output.binary, false);
    assert.equal(r.output.truncated, false);
    assert.match(r.output.body, /^\{/);
  });

  await check("approvals: the person was asked for what changes or leaves the device, never for a read", async () => {
    console.log(`       asked: ${JSON.stringify([...new Set(t.approved)].sort())}`);
    for (const read of ["platform.guide.v1", "platform.store.get.v1", "platform.store.list.v1", "platform.git.status.v1", "platform.git.diff.v1", "platform.git.log.v1", "platform.model.list.v1", "platform.activity.recent.v1", "platform.reminder.list.v1", "platform.launcher.get.v1", "platform.launcher.open.v1", "platform.settings.get.v1"]) {
      assert.ok(!t.approved.includes(read), `${read} is a read and asked for approval`);
    }
    for (const asked of ["platform.settings.set.v1", "platform.command.run.v1", "platform.web.fetch.v1", "platform.git.commit.v1"]) assert.ok(t.approved.includes(asked), `${asked} ran without asking`);
  });

  await check("MCP: the tool list has mini_capabilities and platform__guide__v1, and mini_capabilities returns the guide", async () => {
    const mcp = mcpClient(t.profile);
    try {
      await mcp.start();
      const first = await mcp.whenAllowed("mini_capabilities", {});
      assert.ok(!first.result.isError, first.said.slice(0, 300));
      const names = (await mcp.call("tools/list", {})).result.tools.map((x) => x.name);
      for (const name of ["mini_capabilities", "platform__guide__v1", "platform__web__fetch__v1", "platform__text__shorten__v1"]) assert.ok(names.includes(name), `${name} is not in tools/list (${names.length} tools)`);
      const all = (await mcp.call("tools/call", { name: "mini_capabilities", arguments: {} })).result;
      assert.ok(!all.isError, JSON.stringify(all).slice(0, 400));
      const guide = all.structuredContent ?? JSON.parse(all.content[0].text);
      assert.ok(guide.capabilities.length > 20);
      const one = (await mcp.call("tools/call", { name: "mini_capabilities", arguments: { capability: "host.git" } })).result;
      const git1 = one.structuredContent ?? JSON.parse(one.content[0].text);
      assert.deepEqual(git1.capabilities.map((c) => c.id), ["host.git"]);
      assert.ok(git1.capabilities[0].tools.includes("platform.git.status.v1"));
      const direct = (await mcp.call("tools/call", { name: "platform__guide__v1", arguments: { capability: "notify" } })).result;
      assert.ok(!direct.isError, JSON.stringify(direct).slice(0, 400));
    } finally { await mcp.close(); }
  });

  await check("MCP: without Platform tools installed, mini_capabilities says so in plain words", async () => {
    second = await startRealHost(binary, packages ? resolve(packages) : undefined);
    const other = clients(second);
    const mcp = mcpClient(other.profile);
    try {
      await mcp.start();
      const names = (await mcp.call("tools/list", {})).result.tools.map((x) => x.name);
      assert.ok(names.includes("mini_capabilities"));
      assert.ok(!names.includes("platform__guide__v1"), "the second profile has Platform tools installed");
      // Allowed first (mini_list_apps answers), so the refusal below is about the app and not about the agent.
      const apps = await mcp.whenAllowed("mini_list_apps", {});
      assert.ok(!apps.result.isError, apps.said.slice(0, 300));
      const { result: r, said } = await mcp.whenAllowed("mini_capabilities", {});
      console.log(`       not installed: isError=${r.isError} ${said.slice(0, 200)}`);
      assert.equal(r.isError, true);
      assert.match(said, /Platform tools is not installed in Mini\./);
    } finally { await mcp.close(); await other.stop(); }
  });
} finally {
  await t.stop();
  local.close();
  await model.close();
  await second?.close();
  await host.close();
}
done();
