// Snippets live in storage.kv. The copy itself happens in the view (the clipboard is a browser feature, not a Mini permission).
import { defineWorker } from "@mini/sdk/worker";

const SEED = [
  { id: "sig", title: "Email signature", text: "Best,\nAda" },
  { id: "standup", title: "Standup template", text: "Yesterday: \nToday: \nBlockers: " },
  { id: "iso", title: "Today (ISO date)", text: "{{today}}" },
];

async function load(ctx) {
  const r = await ctx.cap("storage.kv", "get", { key: "snippets" });
  return r?.value ?? SEED;
}
const fill = (s) => ({ ...s, text: s.text.split("{{today}}").join(new Date().toISOString().slice(0, 10)) });

export default defineWorker({
  async "quick.list.v1"(_input, ctx) {
    return { snippets: (await load(ctx)).map(fill) };
  },
  async "quick.add.v1"(input, ctx) {
    const title = String(input?.title ?? "").trim().slice(0, 60);
    const text = String(input?.text ?? "").slice(0, 2000);
    if (!title || !text) throw new Error('"title" and "text" are required');
    const all = await load(ctx);
    all.push({ id: "s" + Date.now().toString(36), title, text });
    await ctx.cap("storage.kv", "set", { key: "snippets", value: all.slice(-100) });
    return { count: all.length };
  },
});
