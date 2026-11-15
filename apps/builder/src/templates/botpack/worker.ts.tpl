// The actions the skill and the bot work with. They run in the host; only ctx.cap(...) reaches outside,
// and only for capabilities declared in manifest.json.
import { defineWorker } from "@mini/sdk/worker";

const MACROS = [
  { id: "ack", title: "Acknowledge", text: "Thanks for getting in touch. I am looking into this now and will come back to you today." },
  { id: "more-info", title: "Ask for details", text: "Could you tell me what you expected to happen, and what happened instead?" },
  { id: "resolved", title: "Resolved", text: "This is fixed now. Reply here if it comes back and I will pick it up again." },
];

async function cases(ctx) {
  const r = await ctx.cap("storage.kv", "get", { key: "cases" });
  return Array.isArray(r?.value) ? r.value : [];
}

export default defineWorker({
  async "desk.macros.list.v1"() {
    return { macros: MACROS };
  },
  async "desk.cases.list.v1"(_input, ctx) {
    return { cases: await cases(ctx) };
  },
  async "desk.cases.log.v1"(input, ctx) {
    const summary = String(input?.summary ?? "").trim().slice(0, 300);
    if (!summary) throw new Error('"summary" is required');
    const outcome = ["answered", "escalated", "waiting"].includes(input?.outcome) ? input.outcome : "answered";
    const list = [...(await cases(ctx)), { summary, outcome, at: Date.now() }].slice(-100);
    await ctx.cap("storage.kv", "set", { key: "cases", value: list });
    return { count: list.length };
  },
});
