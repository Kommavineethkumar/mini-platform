// "What do I have left this month?" on the real binary with the real packages: Bills writes a payment into Spending, a shared cost
// is written down whole, and Mini's agent answers from spending.overview.v1 with everything counted once. A scripted model
// (OpenAI-compatible, local) stands in for a real one: it looks the tool up by words, calls it, and repeats the answer it is given.
//   node tools/e2e/money-together.e2e.mjs --binary target/debug/mini      (needs `pnpm build` first)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { startRealHost } from "./lib.mjs";

const host = await startRealHost(process.argv[process.argv.indexOf("--binary") + 1]);
const call = async (method, path, body) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
const run = async (action, input = {}) => {
  const r = await call("POST", "/actions/invoke", { action, input });
  if (r.status !== "ok") throw new Error(`${action}: ${r.status} ${JSON.stringify(r.error ?? r).slice(0, 300)}`);
  return r.output;
};
const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e?.stack ?? e).split("\n").slice(0, 8).join("\n     ")}`); } };

const seen = [];
const model = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
  let raw = "";
  for await (const c of req) raw += c;
  const body = JSON.parse(raw || "{}"), names = (body.tools ?? []).map((t) => t.function?.name), last = (body.messages ?? []).at(-1);
  seen.push({ names, last });
  const text = last?.role === "tool" ? (typeof last.content === "string" ? last.content : JSON.stringify(last.content)) : "";
  const left = /"left":\s*(-?[\d.]+)/.exec(text)?.[1], tool = names.find((n) => /^spending_+overview_+v1$/.test(n));
  const plan = left ? { text: `You have ${left} left.` } : tool ? [tool, {}] : ["find_tools", { query: "what is left this month after the bills" }];
  const send = (o) => res.write(`data: ${JSON.stringify({ id: `c${seen.length}`, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
  res.writeHead(200, { "content-type": "text/event-stream" });
  send({ choices: [{ index: 0, delta: plan.text ? { role: "assistant", content: plan.text } : { role: "assistant", tool_calls: [{ index: 0, id: `t${seen.length}`, type: "function", function: { name: plan[0], arguments: JSON.stringify(plan[1]) } }] } }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: plan.text ? "stop" : "tool_calls" }] });
  send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
  res.end("data: [DONE]\n\n");
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));

try {
  await host.install("dev.mini.spending");
  await run("spending.currency.set.v1", { currency: "EUR" });
  await run("spending.limit.set.v1", { limit: 2000 });
  await run("spending.add.v1", { amount: 100, what: "Groceries", date: day });
  await check("Spending alone still answers, and says what it could not read", async () => {
    const o = await run("spending.overview.v1");
    assert.deepEqual([o.spent, o.left, o.notIncluded.length], [100, 1900, 2]);
  });
  for (const app of ["dev.mini.bills", "dev.mini.sharedcosts", "dev.mini.agent"]) await host.install(app);
  await run("bills.currency.set.v1", { currency: "EUR" });
  await run("bills.add.v1", { name: "Rent", amount: 900, howOften: "1 month", next: day, payMyself: true });
  await run("bills.paid.v1", { name: "Rent" });
  await run("bills.spending.set.v1", { name: "Rent" });
  await run("bills.add.v1", { name: "Music", amount: 11, howOften: "1 month", next: day });
  await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Ana", "Ben", "Carla"], currency: "EUR" });
  await run("sharedcosts.cost.add.v1", { group: "Flat", what: "Dinner", amount: 80, date: day });
  await run("spending.add.v1", { amount: 80, what: "dinner with the flat", date: day });
  let o;
  await check("the three apps are joined, and what stands twice counts once", async () => {
    o = await run("spending.overview.v1");
    // 100 groceries, 900 rent (in both), 11 music (in Bills alone), and 20 of the 80 for dinner.
    assert.deepEqual([o.inSpending, o.paidBills.total, o.countedOnce.total, o.spent, o.left, o.notIncluded], [1080, 11, 60, 1031, 969, []]);
    assert.deepEqual(o.owed.balances, [{ currency: "EUR", youOwe: 0, owedToYou: 60 }]);
  });
  await check("the agent finds it by words and answers from it, without being asked for permission", async () => {
    await call("POST", "/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, models: ["mock-agent-1"], default: true });
    const a = await run("agent.ask.v1", { prompt: "What do I have left this month?" });
    assert.match(JSON.stringify(a), /You have 969 left\./);
    assert.ok(seen.some((s) => s.last?.content?.includes?.("find_tools")) || seen.some((s) => s.names.some((n) => /overview/.test(n))));
    assert.equal((await call("GET", "/requests?status=pending")).length, 0);
  });
  await check("nothing was changed by looking", async () => { assert.equal((await run("spending.month.v1")).count, 3); });
  console.log(`\n${o?.text ?? ""}\n`);
} finally {
  model.close();
  await host.close();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
