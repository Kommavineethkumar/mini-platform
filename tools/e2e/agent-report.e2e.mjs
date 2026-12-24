// A report the Agent writes from two apps, on the real host: the figures are read and worked out by code, each says which app it
// is from, and Update facts in Notes reads them again and keeps what the person wrote.
//
//   node tools/e2e/agent-report.e2e.mjs --binary target/debug/mini     (packages/.local packed: pnpm build)
//
// Stand-in: the model is scripted (OpenAI-compatible, local). It names facts and never says a figure. Everything else is the product.
import { createServer } from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

if (!process.argv.includes("--binary") && !process.env.MINI_E2E_BINARY) { console.log("needs --binary <mini>: the Agent and Notes run on a real host"); process.exit(1); }
const AGENT = "dev.mini.agent", NOTES = "dev.mini.notes", SPENDING = "dev.mini.spending", BILLS = "dev.mini.bills";
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await wait(150); } };
const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString("sv");

const month = { action: "spending.month.v1", input: {} }, bills = { action: "bills.upcoming.v1", input: { days: 20 } };
const REPORT = {
  title: "This month so far", text: "I spent {{spent}} so far, {{food}} of it on food.\n\n## Bills that are coming\n\n{{bills}}\n\nWith these it comes to {{all}}.",
  facts: [
    { name: "spent", ...month, value: "total", as: "money" },
    { name: "food", ...month, rows: "byCategory", where: [{ field: "name", is: "Food" }], calc: "sum", field: "total", as: "money" },
    { name: "bills", ...bills, rows: "payments", calc: "table", show: ["name", { field: "date", as: "date" }, { field: "amount", as: "money" }] },
    { name: "due", ...bills, value: "total", as: "money" },
    { name: "all", of: ["spent", "due"], calc: "sum" },
  ],
};
/** Finds the report tool as a model does, uses it once, and answers. */
const replies = [];
const model = createServer(async (req, res) => {
  if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); }
  let raw = ""; for await (const c of req) raw += c;
  const body = JSON.parse(raw), msgs = body.messages ?? [], since = msgs.slice(msgs.map((m) => m.role).lastIndexOf("user") + 1);
  const used = since.flatMap((m) => m.tool_calls ?? []).map((t) => t.function.name), offered = (body.tools ?? []).map((t) => t.function?.name);
  const write = offered.find((n) => /report_+write/.test(n));
  const call = used.some((n) => /report_+write/.test(n)) || body.tools === undefined ? null : write ? [write, REPORT] : used.includes("find_tools") ? null : ["find_tools", { query: "write a report from facts in my apps" }];
  replies.push(...since.filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content)));
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (o) => res.write(`data: ${JSON.stringify({ id: `c${Date.now()}`, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
  send({ choices: [{ index: 0, delta: call ? { role: "assistant", tool_calls: [{ index: 0, id: `call_${used.length}`, type: "function", function: { name: call[0], arguments: JSON.stringify(call[1]) } }] } : { role: "assistant", content: "Your report is a note." } }] });
  send({ choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }] });
  send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
  res.end("data: [DONE]\n\n");
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));

const { host, open, errors, close } = await setup();
const api = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`); return JSON.parse(text);
};
const invoke = async (action, input = {}) => { const r = await api("POST", "/api/v1/actions/invoke", { action, input, waitMs: 40000 }); if (r.status !== "ok") throw new Error(`${action}: ${JSON.stringify(r).slice(0, 400)}`); return r.output; };

const asked = []; let answering = true;
const person = (async () => {
  while (answering) {
    for (const r of await api("GET", "/api/v1/requests?status=pending").catch(() => [])) { asked.push(`${r.actor?.appId} ${r.action}`); await api("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" }).catch(() => undefined); }
    await wait(150);
  }
})();
const note = async () => { const { notes } = await invoke("notes.list.v1"); const n = notes.find((x) => /This month so far/.test(x.title)); return n && { id: n.id, ...await invoke("notes.get.v1", { id: n.id }) }; };
const textOf = (n) => n.markdown ?? n.text ?? n.body ?? n.note?.markdown ?? n.note?.text ?? JSON.stringify(n);

try {
  for (const app of [SPENDING, BILLS, NOTES, AGENT]) await host.install(app);
  await api("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, models: ["mock-agent-1"], default: true });
  await invoke("spending.add.v1", { amount: 12.5, what: "Lunch", category: "Food" });
  await invoke("spending.add.v1", { amount: 40, what: "Groceries", category: "Food" });
  await invoke("spending.add.v1", { amount: 100.25, what: "Shoes" });
  await invoke("bills.add.v1", { name: "Rent", amount: 900, howOften: "1 month", next: day(5) });
  await invoke("bills.add.v1", { name: "Music", amount: 9.99, howOften: "1 month", next: day(8) });
  asked.length = 0;

  let made;
  await check("the Agent writes the report as a note, and asks once", async () => {
    await invoke("agent.ask.v1", { prompt: "Write a report of this month: what I spent and the bills that are coming." });
    made = await waitFor("the note", note);
    const t = textOf(made);
    assert(/152\.75/.test(t) && /52\.50/.test(t) && /1,062\.74/.test(t), t);
    assert(/\[Spending\]\(mini:/.test(t) && /\[Bills\]\(mini:/.test(t), t);
    assert(asked.length === 1 && /notes\.create/.test(asked[0]), `asked: ${JSON.stringify(asked)}`);
  });
  if (process.env.SHOW) console.log(replies.join("\n"), made && textOf(made));

  const { page, frame } = await open(NOTES, { w: 1100, h: 760, params: { note: made?.id } });
  await frame.getByText("This month so far").first().click();
  await frame.getByRole("button", { name: "Update facts" }).waitFor();
  await snap(page, "report-note");
  asked.length = 0;
  await check("Update facts reads the apps again, keeps what the person wrote, and asks nothing", async () => {
    await invoke("notes.append.v1", { id: made.id, text: "I must spend less on shoes." });
    await invoke("spending.add.v1", { amount: 7.25, what: "Coffee", category: "Food" });
    await waitFor("the added line in the view", async () => (await frame.locator("textarea").evaluateAll((els) => els.map((x) => x.value))).some((t) => /less on shoes/.test(t)));
    asked.length = 0;
    await frame.getByRole("button", { name: "Update facts" }).click();
    const t = await waitFor("the new total in the note", async () => { const x = textOf(await note()); return /160(\.00)?\b/.test(x) && x; }, 15000);
    assert(/59\.75/.test(t) && /1,069\.99/.test(t) && /I must spend less on shoes\./.test(t) && !/152\.75/.test(t), t);
    assert(asked.length === 0, `asked: ${JSON.stringify(asked)}`);
  });
  await snap(page, "report-updated");
  for (const theme of ["light", "dark"]) {
    const v = await open(NOTES, { w: 1100, h: 760, theme, params: { note: made?.id } });
    await v.frame.getByText("This month so far").first().click();
    await v.frame.getByText("Preview", { exact: true }).click();
    await wait(500);
    await snap(v.page, `report-read-${theme}`);
  }
} finally {
  answering = false; await person; model.close(); await close();
}
done(errors);
