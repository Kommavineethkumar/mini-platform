// Headless actions: the view, the agent and both Dashboard widgets call the same code.
// A widget action returns WidgetData: a small object with a `kind` that the Dashboard draws. It must not change anything.
import { defineWorker } from "@mini/sdk/worker";

const KEY = "items";
const SAMPLE = [{ id: "s1", title: "Plan the week", done: true }, { id: "s2", title: "Review open requests", done: false }, { id: "s3", title: "Send the summary", done: false }];

async function load(ctx) {
  const r = await ctx.cap("storage.kv", "get", { key: KEY });
  return Array.isArray(r?.value) ? r.value : SAMPLE;
}
const save = (ctx, items) => ctx.cap("storage.kv", "set", { key: KEY, value: items });

export default defineWorker({
  async "pulse.items.list.v1"(_input, ctx) {
    return { items: await load(ctx) };
  },
  async "pulse.items.add.v1"(input, ctx) {
    const title = String(input?.title ?? "").trim().slice(0, 120);
    if (!title) throw new Error('"title" is required');
    const items = [...(await load(ctx)), { id: "i" + Date.now().toString(36), title, done: false }].slice(-200);
    await save(ctx, items);
    return { count: items.length };
  },
  async "pulse.items.toggle.v1"(input, ctx) {
    const items = (await load(ctx)).map((i) => (i.id === input?.id ? { ...i, done: !i.done } : i));
    await save(ctx, items);
    return { count: items.filter((i) => !i.done).length };
  },
  // Widget data, kind "list": rows with a title, and a footer line. When there is nothing to list it says why with kind "empty".
  async "pulse.widget.open.v1"(_input, ctx) {
    const items = await load(ctx);
    const open = items.filter((i) => !i.done);
    if (!open.length) return { kind: "empty", title: "Open items", empty: { text: items.length ? "Everything is done." : "Nothing to track yet." } };
    return {
      kind: "list", title: "Open items",
      items: open.slice(0, 8).map((i) => ({ id: i.id, title: i.title })),
      footer: { text: open.length + " open of " + items.length },
    };
  },
  // Widget data, kind "metric": one number (a stat), its unit and a caption.
  async "pulse.widget.done.v1"(_input, ctx) {
    const items = await load(ctx);
    const done = items.filter((i) => i.done).length;
    return { kind: "metric", title: "Done", value: done, unit: "of " + items.length, caption: items.length - done + " still open" };
  },
});
