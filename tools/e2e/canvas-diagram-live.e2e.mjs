import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { check, done, setup } from "./lib.mjs";

// Describe a diagram (Labs) answered by a real model instead of a scripted one: the same dialog, driven the way a
// person does in Mini's own shell, with the host's provider pointed at a keyless OpenAI-compatible server the caller
// already has running on loopback (llama.cpp's llama-server, Ollama, LM Studio). Not part of the gate: it needs a
// model on the machine and its answers differ from run to run. It measures, and writes what it saw.
//
//   node tools/e2e/canvas-diagram-live.e2e.mjs --binary target/debug/mini --model-url http://127.0.0.1:8080/v1 \
//     [--model qwen2.5-7b-instruct] [--out /tmp/diagram-live] [--only refine] [--rounds 1]
//
// A relay on loopback sits between the host and the model and writes down every request and every answer as the
// model gave it, so an ask's outcome (read first time, read after the repair, not read) is counted from what was
// really sent, and Cancel is judged from the model's side: when the host hung up, and when the model stopped writing.
// It refuses a model that is not on loopback: nothing here may leave the machine.
const APP = "dev.mini.canvas";
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const MODEL_URL = arg("model-url", process.env.MINI_E2E_MODEL_URL);
const MODEL = arg("model", process.env.MINI_E2E_MODEL ?? "local");
const OUT = arg("out", null);
const ONLY = arg("only", null);
const ROUNDS = Number(arg("rounds", 1));
const ANSWER_WAIT_MS = Number(arg("wait", 240000));

if (!MODEL_URL) { console.error("canvas-diagram-live needs a local model: pass --model-url http://127.0.0.1:<port>/v1"); process.exit(2); }
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(MODEL_URL).hostname)) { console.error(`canvas-diagram-live only talks to a model on loopback, not ${new URL(MODEL_URL).hostname}`); process.exit(2); }

const FLOW_SEED = "flowchart TD\n  A[Write code] --> B[Open pull request]\n  B --> C{Review passes?}\n  C -->|yes| D[Merge]\n  C -->|no| A\n  D --> E[Deploy]\n";
const MIND_SEED = "mindmap\n  Product launch\n    Marketing\n      Blog post\n      Email campaign\n    Engineering\n      Feature freeze\n      Load testing\n    Support\n      Help articles\n";

/** What a person might type. `want` is the Diagram kind control; `seed` is put on the board first; `pick` selects one layer by its text. */
const ASKS = [
  { id: "new-01", mode: "new", want: "Auto", ask: "How a support ticket moves from new to resolved" },
  { id: "new-02", mode: "new", want: "Auto", ask: "User login with email and password, including a wrong password and a locked account" },
  { id: "new-03", mode: "new", want: "Auto", ask: "Ideas for a team offsite" },
  { id: "new-04", mode: "new", want: "Auto", ask: "The parts of a web application and how a request travels through them" },
  { id: "new-05", mode: "new", want: "Auto", ask: "Everything we need to think about before launching a mobile app" },
  { id: "new-06", mode: "new", want: "Auto", ask: "ci pipeline: lint, test, build, deploy to staging, manual approval, deploy to prod, rollback if health check fails" },
  { id: "new-07", mode: "new", want: "Auto", ask: "How to make a cup of tea" },
  { id: "new-08", mode: "new", want: "Auto", ask: "Ein Bestellprozess im Onlineshop: Warenkorb, Bezahlung, Versand, Rücksendung" },
  { id: "new-09", mode: "new", want: "Flowchart", ask: "Hiring: application, phone screen, interview loop, offer or rejection" },
  { id: "new-10", mode: "new", want: "Flowchart", ask: "An incident response process with severity levels, paging on-call, mitigation, and a postmortem at the end" },
  { id: "new-11", mode: "new", want: "Flowchart", ask: "Expense approval: under $100 is automatic, under $1000 needs a manager, anything more needs finance & the CFO" },
  { id: "new-12", mode: "new", want: "Flowchart", ask: "Order fulfilment across three teams: Sales takes the order, Warehouse picks and packs, Shipping delivers. Group the steps by team." },
  { id: "new-13", mode: "new", want: "Flowchart", ask: "What happens when I type a URL into a browser (DNS, TCP, TLS, HTTP request/response, render)" },
  { id: "new-14", mode: "new", want: "Flowchart", ask: "A password reset flow. Show the email step, the \"link expired?\" check, and what happens for an unknown address" },
  { id: "new-15", mode: "new", want: "Flowchart", ask: "A git branching workflow with feature branches, code review, main and release tags" },
  { id: "new-16", mode: "new", want: "Flowchart", ask: "Data pipeline: ingest from Kafka and S3, validate, transform, load into the warehouse; bad rows go to a dead-letter queue" },
  { id: "new-17", mode: "new", want: "Mind map", ask: "Planning a wedding" },
  { id: "new-18", mode: "new", want: "Mind map", ask: "Topics to cover in a JavaScript course for beginners" },
  { id: "new-19", mode: "new", want: "Mind map", ask: "Risks for a startup: market, team, money, legal, technology" },
  { id: "new-20", mode: "new", want: "Mind map", ask: "Our Q3 goals: grow revenue 20%, cut churn, ship v2.0 (mobile + offline), hire 3 engineers" },
  { id: "new-21", mode: "new", want: "Mind map", ask: "Healthy habits" },
  { id: "new-22", mode: "new", want: "Auto", ask: "A sequence diagram of a client calling an API that calls a database" },
  { id: "new-23", mode: "new", want: "Auto", ask: "State machine for a traffic light, with a flashing-red fault mode" },
  { id: "new-24", mode: "new", want: "Auto", ask: "org chart: CEO; under her a CTO (2 engineering managers), a CFO and a head of sales" },
  { id: "refine-01", mode: "refine", seed: FLOW_SEED, ask: "Add a step that runs automated tests before review" },
  { id: "refine-02", mode: "refine", seed: FLOW_SEED, ask: "Remove the deploy step" },
  { id: "refine-03", mode: "refine", seed: FLOW_SEED, ask: "Rename Merge to Squash and merge" },
  { id: "refine-04", mode: "refine", seed: FLOW_SEED, ask: "After deploy, add a check: is it healthy? If not, roll back, then go back to writing code" },
  { id: "refine-05", mode: "refine", seed: FLOW_SEED, ask: "Make it left to right" },
  { id: "refine-06", mode: "refine", seed: FLOW_SEED, ask: "Add a security review that happens only for changes touching auth" },
  { id: "mind-01", mode: "refine", seed: MIND_SEED, ask: "Add a Sales branch with two ideas" },
  { id: "mind-02", mode: "refine", seed: MIND_SEED, ask: "Remove Support" },
  { id: "mind-03", mode: "refine", seed: MIND_SEED, ask: "Rename Marketing to Go-to-market and add a launch video under it" },
  { id: "branch-01", mode: "refine", seed: MIND_SEED, pick: "Engineering", ask: "Add three more things engineering must do before launch" },
  { id: "branch-02", mode: "refine", seed: MIND_SEED, pick: "Marketing", ask: "Replace the email campaign with a webinar" },
  { id: "children-01", mode: "children", seed: "mindmap\n  Reduce customer churn\n" },
  { id: "children-02", mode: "children", seed: "mindmap\n  Kubernetes migration\n" },
  { id: "children-03", mode: "children", seed: MIND_SEED, pick: "Support" },
  { id: "children-04", mode: "children", seed: MIND_SEED, pick: "Load testing" },
];
const TITLE = { new: "Describe a diagram", refine: "Refine diagram", children: "Suggest children" };

/** A loopback relay to the model that keeps what went each way. */
async function startRelay(target) {
  const to = new URL(target);
  const prefix = to.pathname.replace(/\/$/, "");
  const calls = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const sent = Buffer.concat(chunks);
      const at = Date.now();
      let body = null;
      try { body = sent.length ? JSON.parse(sent.toString("utf8")) : null; } catch { /* not JSON: relayed as it is */ }
      const call = req.method === "POST" ? { at, body, text: "", finish: null, status: 0, firstMs: null, endMs: null, hungUpMs: null, usage: null, timings: null } : null;
      if (call) calls.push(call);
      const headers = { ...req.headers, host: to.host };
      delete headers.authorization; // a local model takes no key, and none is passed on
      const up = request({ host: to.hostname, port: to.port, method: req.method, path: prefix + req.url.replace(/^\/v1/, ""), headers }, (back) => {
        if (call) call.status = back.statusCode;
        res.writeHead(back.statusCode, back.headers);
        let rest = "";
        back.on("data", (c) => {
          res.write(c);
          if (!call) return;
          call.firstMs ??= Date.now() - at;
          rest += c.toString("utf8");
          const lines = rest.split("\n");
          rest = lines.pop();
          for (const line of lines) {
            if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
            try {
              const j = JSON.parse(line.slice(5));
              call.text += j.choices?.[0]?.delta?.content ?? "";
              call.finish = j.choices?.[0]?.finish_reason ?? call.finish;
              call.usage = j.usage ?? call.usage;
              call.timings = j.timings ?? call.timings;
            } catch { /* a partial or foreign line */ }
          }
        });
        back.on("end", () => { if (call) call.endMs = Date.now() - at; res.end(); });
      });
      up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      // The host hanging up is passed straight on, the way it would reach the model without the relay.
      res.on("close", () => { if (call && call.endMs === null) call.hungUpMs = Date.now() - at; up.destroy(); });
      up.end(sent);
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const close = () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
  return { calls, url: `http://127.0.0.1:${server.address().port}/v1`, close };
}

/** llama-server's slots, where it has them: whether the model is still writing. Null where the runtime has no such page. */
async function busy() {
  try {
    const r = await fetch(`${new URL(MODEL_URL).origin}/slots`);
    if (!r.ok) return null;
    return (await r.json()).some((s) => s.is_processing);
  } catch { return null; }
}

const t = await setup();
if (!t.host.install) { await t.close(); throw new Error("canvas-diagram-live needs the real host: pass --binary target/debug/mini"); }
const relay = await startRelay(MODEL_URL);
const results = [];
let cancel = null;
if (OUT) mkdirSync(OUT, { recursive: true });
try {
  const api = async (method, path, body) => {
    const r = await fetch(`${t.host.url}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${t.host.shellToken}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  await t.host.install(APP);
  await api("POST", "models/providers", { id: "local", kind: "openai_compatible", baseUrl: relay.url, models: [MODEL], default: true });
  await api("PUT", `apps/${APP}/settings`, { labsDiagram: true });

  const { page, frame } = await t.open(APP, { w: 1300, h: 800, shell: "Canvas" });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const canvas = frame.getByRole("application", { name: /^Canvas with/ });
  const label = async () => (await canvas.getAttribute("aria-label")) ?? "";
  const waitLabel = async (re) => {
    try { await frame.waitForFunction((src) => new RegExp(src).test(document.querySelector("canvas")?.getAttribute("aria-label") ?? ""), re.source, { timeout: 10000 }); }
    catch { throw new Error(`canvas label never matched ${re}; it says "${await label()}"`); }
  };
  const clear = async () => {
    for (let i = 0; i < 4 && await frame.getByRole("dialog").count(); i++) await page.keyboard.press("Escape");
    await canvas.focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press(`${MOD}+a`);
    await page.keyboard.press("Delete");
    await waitLabel(/^Canvas with 0 shapes$/);
  };
  const command = async (words) => {
    await canvas.focus();
    await page.keyboard.press("/");
    await frame.getByRole("combobox", { name: "Search commands" }).waitFor();
    await frame.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search commands");
    await page.keyboard.type(words);
    await frame.getByRole("option").first().waitFor();
    const first = (await frame.getByRole("option").first().textContent() ?? "").trim();
    await page.keyboard.press("Enter");
    await frame.getByRole("combobox", { name: "Search commands" }).waitFor({ state: "detached" });
    return first;
  };
  const paste = async (text) => {
    await page.evaluate((s) => navigator.clipboard.writeText(s), text);
    await canvas.focus();
    await page.keyboard.press(`${MOD}+v`);
    await waitLabel(/with [1-9]\d* shapes?/);
  };
  /** The board as Mermaid, the way Copy as Mermaid writes it; empty where the board has no diagram. */
  const boardText = async () => {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await canvas.focus();
    await page.keyboard.press("Escape");
    await frame.getByRole("button", { name: "Export", exact: true }).click();
    await frame.locator("[role=menuitem]").filter({ hasText: /^Whole board/ }).first().click();
    await frame.locator("[role=menuitem]").filter({ hasText: /^Copy as Mermaid/ }).first().click();
    await page.waitForTimeout(200);
    return page.evaluate(() => navigator.clipboard.readText());
  };
  /** Put the ask's starting board down and select what the ask is about. */
  const prepare = async (a) => {
    await clear();
    if (!a.seed) return;
    await paste(a.seed);
    await canvas.focus();
    await page.keyboard.press("Escape");
    if (a.pick) {
      if (!(await frame.locator("ul.layers").count())) await frame.getByRole("button", { name: "Layers", exact: true }).click();
      await frame.locator("ul.layers").waitFor();
      // Layers name a shape by its kind, not its text, and list the newest first: the seed's nth node is the nth box from the end.
      // That the right one was picked is checked afterwards, against what was sent to the model.
      const nth = a.seed.split("\n").slice(1).filter((l) => l.trim()).findIndex((l) => l.trim() === a.pick);
      const boxes = frame.locator("ul.layers li button").filter({ hasText: /^Rectangle/ });
      await boxes.nth((await boxes.count()) - 1 - nth).click();
    } else {
      await canvas.focus();
      await page.keyboard.press(`${MOD}+a`);
    }
    await waitLabel(/selected/);
  };
  /** Open the dialog for the ask and send it. Children sends as it opens. */
  const send = async (a) => {
    if (a.mode === "new") await frame.getByRole("button", { name: "Describe a diagram", exact: true }).click();
    else {
      const ran = await command(TITLE[a.mode]);
      if (ran !== TITLE[a.mode] && !ran.startsWith(TITLE[a.mode])) throw new Error(`"${TITLE[a.mode]}" is not offered for this selection (the menu's first match was "${ran}")`);
    }
    const dialog = frame.getByRole("dialog", { name: TITLE[a.mode] });
    await dialog.waitFor();
    if (a.mode === "children") return dialog;
    if (a.want && a.want !== "Auto") await dialog.getByRole("radio", { name: a.want, exact: true }).click();
    await dialog.getByRole("textbox", { name: a.mode === "new" ? "Describe the diagram" : "What to change" }).fill(a.ask);
    await dialog.getByRole("button", { name: a.mode === "new" ? "Generate" : "Refine", exact: true }).click();
    return dialog;
  };
  const texts = (loc) => loc.allInnerTexts().then((all) => all.map((s) => s.trim()).filter(Boolean));

  /** One ask from the first keystroke to the board, and everything the dialog and the model said on the way. */
  const run = async (a, round) => {
    const r = { id: a.id, round, mode: a.mode, want: a.want ?? null, pick: a.pick ?? null, ask: a.ask ?? null, outcome: "error" };
    const from = relay.calls.length;
    try {
      await prepare(a);
      r.before = await label();
      const started = Date.now();
      const dialog = await send(a);
      const act = a.mode === "new" ? "Insert" : "Apply";
      const settled = dialog.getByRole("button", { name: new RegExp(`^(${act}|Try again)$`) });
      await settled.first().waitFor({ timeout: ANSWER_WAIT_MS });
      r.ms = Date.now() - started;
      const ready = (await dialog.getByRole("button", { name: act, exact: true }).count()) > 0;
      const calls = relay.calls.slice(from);
      r.calls = calls.map((c) => ({ ms: c.endMs, firstMs: c.firstMs, finish: c.finish, status: c.status, tokens: c.usage?.completion_tokens ?? c.timings?.predicted_n ?? null, maxTokens: c.body?.max_tokens ?? null, reply: c.text }));
      r.prompts = calls.map((c) => c.body?.messages?.map((m) => m.content).join("\n---\n") ?? "");
      if (a.pick) {
        const root = a.seed.split("\n")[1].trim();
        if (!r.prompts[0]?.includes(a.pick) || r.prompts[0].includes(root)) throw new Error(`the model was not sent "${a.pick}" alone: the script picked the wrong layer`);
      }
      r.outcome = !ready ? "failed" : calls.length > 1 ? "repaired" : "first";
      r.found = (await texts(dialog.locator(".canvas-diagram-found"))).join(" ");
      r.warnings = await texts(dialog.locator(".canvas-mermaid-warnings li"));
      r.errors = await texts(dialog.locator(".canvas-mermaid-error"));
      assert.equal(await label(), r.before, "nothing reaches the board before the person says so");
      if (ready) {
        const go = dialog.getByRole("button", { name: act, exact: true });
        r.offered = await go.isEnabled();
        if (r.offered) {
          await go.click();
          await dialog.waitFor({ state: "detached", timeout: 10000 });
          await page.waitForTimeout(300);
          r.after = await label();
          r.board = await boardText();
          if (OUT) {
            await command("Zoom to fit");
            await page.waitForTimeout(400);
            await page.screenshot({ path: join(OUT, `${a.id}${round > 1 ? `-r${round}` : ""}.png`) });
          }
        }
      }
    } catch (e) {
      r.harness = String(e.message ?? e).split("\n")[0];
      r.calls ??= relay.calls.slice(from).map((c) => ({ ms: c.endMs, finish: c.finish, status: c.status, reply: c.text }));
    }
    results.push(r);
    const took = r.ms ? `${(r.ms / 1000).toFixed(1)}s` : "-";
    console.log(`  ${r.outcome.padEnd(8)} ${a.id}${round > 1 ? ` (round ${round})` : ""}  ${took}  ${r.found || r.errors?.[0] || r.harness || ""}`);
  };

  await frame.getByText("Pick a tool and drag on the canvas to draw.").waitFor();
  const wanted = ASKS.filter((a) => !ONLY || a.id.includes(ONLY));
  for (let round = 1; round <= ROUNDS; round++) for (const a of wanted) await run(a, round);

  if (!ONLY || "cancel".includes(ONLY)) {
    await check("cancel: the host hangs up on the model mid-answer, the model stops writing, and nothing is asked again or added", async () => {
      await clear();
      const from = relay.calls.length;
      await frame.getByRole("button", { name: "Describe a diagram", exact: true }).click();
      const dialog = frame.getByRole("dialog", { name: "Describe a diagram" });
      await dialog.getByRole("textbox", { name: "Describe the diagram" }).fill("Every step of building a house, from buying land to moving in, in as much detail as fits");
      await dialog.getByRole("button", { name: "Generate", exact: true }).click();
      await dialog.getByText(/lines? written so far/).waitFor({ timeout: ANSWER_WAIT_MS });
      const call = relay.calls[from];
      const wasBusy = await busy();
      const pressed = Date.now();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      let hungUp = null, idle = null;
      for (let i = 0; i < 100 && (hungUp === null || idle === null); i++) {
        if (hungUp === null && call.hungUpMs !== null) hungUp = call.at + call.hungUpMs - pressed;
        if (idle === null && (wasBusy === null || !(await busy()))) idle = Date.now() - pressed;
        await page.waitForTimeout(50);
      }
      const written = call.text.length;
      await page.waitForTimeout(3000);
      cancel = { hungUpMs: hungUp, modelIdleMs: wasBusy === null ? null : idle, slotsSeen: wasBusy !== null, wasBusy, charsAtCancel: written, charsLater: call.text.length, finished: call.endMs !== null, requestsAfter: relay.calls.length - from - 1, board: await label() };
      assert.ok(hungUp !== null && hungUp < 1000, `the host hung up ${hungUp} ms after Cancel`);
      assert.equal(call.endMs, null, "the answer was cut off, not finished");
      if (wasBusy !== null) assert.ok(idle !== null && idle < 5000, "the model stopped writing");
      assert.equal(relay.calls.length - from, 1, "nothing was asked again");
      assert.equal(await label(), "Canvas with 0 shapes", "nothing was added");
    });
  }
} finally {
  await t.close();
  await relay.close();
}

const of = (mode) => results.filter((r) => mode.includes(r.mode === "refine" && r.pick ? "branch" : r.mode));
const rate = (rs) => {
  const first = rs.filter((r) => r.outcome === "first").length, repaired = rs.filter((r) => r.outcome === "repaired").length;
  const failed = rs.filter((r) => r.outcome === "failed").length, error = rs.filter((r) => r.outcome === "error").length;
  return { asks: rs.length, first, repaired, failed, error, repairTried: repaired + failed };
};
const totals = { all: rate(results), new: rate(of(["new"])), refine: rate(of(["refine"])), branch: rate(of(["branch"])), children: rate(of(["children"])) };
console.log(`\n${totals.all.asks} asks: ${totals.all.first} read first time, ${totals.all.repaired} read after the repair, ${totals.all.failed} not read${totals.all.error ? `, ${totals.all.error} the script could not finish` : ""}`);
if (cancel) console.log(`cancel: host hung up after ${cancel.hungUpMs} ms${cancel.slotsSeen ? `, model idle after ${cancel.modelIdleMs} ms` : ""}; ${cancel.charsAtCancel} characters written then, ${cancel.charsLater} three seconds later`);
if (OUT) { writeFileSync(join(OUT, "report.json"), JSON.stringify({ model: MODEL, modelUrl: MODEL_URL, at: new Date().toISOString(), totals, cancel, results }, null, 2)); console.log(`report: ${join(OUT, "report.json")}`); }
// A model's answer not being readable is the finding, not a failure of this script; the script fails on what it could not drive.
done([...t.errors.filter((e) => !/Failed to load resource/.test(e)), ...results.filter((r) => r.outcome === "error").map((r) => `${r.id}: ${r.harness}`)]);
