// Headless actions: run in the host (QuickJS), so the agent, the command line, the launcher, the widget and your own screen all
// call the same code. Only `ctx.cap(...)` reaches the outside world, and only for capabilities declared in manifest.json.
import type { LauncherAnswer, WidgetData } from "@mini/sdk";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { MAX_NOTE, cleanItem, inOrder, matching, titleProblem, type Item } from "./items";
import { MAX_RECORDS, createStore } from "./store";

type None = Record<string, never>;
export type Actions = {
  "__NS__.list.v1": { input: { query?: string }; output: { items: Item[]; total: number } };
  "__NS__.add.v1": { input: { title: string; note?: string }; output: { item: Item } };
  "__NS__.update.v1": { input: { id: string; title?: string; note?: string; done?: boolean }; output: { item: Item } };
  "__NS__.remove.v1": { input: { id: string }; output: { item: Item } };
  "__NS__.restore.v1": { input: { item: Item }; output: { item: Item } };
  "__NS__.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "__NS__.widget.v1": { input: None; output: WidgetData };
__SURFACE_TYPES__};

const store = (ctx: WorkerCtx) => createStore(ctx, "item:", cleanItem);

async function existing(ctx: WorkerCtx, id: unknown): Promise<Item> {
  const item = typeof id === "string" ? await store(ctx).get(id) : null;
  if (!item) throw new Error("That item is not in the list any more.");
  return item;
}

/** The item to keep, or the sentence a person or an agent reads when something in it is wrong. */
function checked(raw: Omit<Item, "note"> & { note?: string }): Item {
  const problem = titleProblem(raw.title) ?? ((raw.note?.length ?? 0) > MAX_NOTE ? `A note can have up to ${MAX_NOTE} characters.` : null);
  const item = problem ? null : cleanItem(raw);
  if (!item) throw new Error(problem ?? "That is not an item of this list.");
  return item;
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export default defineWorker<Actions>({
  async "__NS__.list.v1"(input, ctx) {
    const all = await store(ctx).all();
    return { items: inOrder(matching(all, String(input?.query ?? ""))), total: all.length };
  },

  async "__NS__.add.v1"(input, ctx) {
    const item = checked({ id: newId(), title: input?.title, note: input?.note, done: false, createdAt: Date.now() });
    if ((await store(ctx).all()).length >= MAX_RECORDS) throw new Error(`The list is full (${MAX_RECORDS} items). Delete some to add more.`);
    await store(ctx).put(item);
    return { item };
  },

  async "__NS__.update.v1"(input, ctx) {
    const before = await existing(ctx, input?.id);
    const item = checked({ ...before, title: input.title ?? before.title, note: input.note ?? before.note, done: input.done ?? before.done });
    await store(ctx).put(item);
    return { item };
  },

  async "__NS__.remove.v1"(input, ctx) {
    const item = await existing(ctx, input?.id);
    await store(ctx).remove(item.id);
    return { item };
  },

  async "__NS__.restore.v1"(input, ctx) {
    const item = cleanItem(input?.item);
    if (!item) throw new Error("That is not an item of this list.");
    await store(ctx).put(item);
    return { item };
  },

  // A list Mini draws in its launcher (Mod+K). The first action of a row is what Return does.
  async "__NS__.find.v1"(_input, ctx) {
    const items = inOrder(await store(ctx).all()).slice(0, 200);
    return {
      screen: "list",
      placeholder: "Search __TITLE__",
      empty: { title: "Nothing here yet", text: "Add your first item from the launcher or in __TITLE__." },
      items: items.map((it) => ({
        id: it.id,
        title: it.title,
        ...(it.note ? { subtitle: it.note.split("\n")[0].slice(0, 120) } : {}),
        ...(it.done ? { icon: "check" } : {}),
        actions: [
          { do: "open", title: "Open", view: "main", params: { item: it.id } },
          { do: "copy", title: "Copy title", text: it.title },
          { do: "run", title: it.done ? "Mark as open" : "Mark as done", action: "__NS__.update.v1", input: { id: it.id, done: !it.done }, after: "refresh" },
          { do: "run", title: "Delete", action: "__NS__.remove.v1", input: { id: it.id }, after: "refresh", tone: "danger" },
        ],
      })),
    };
  },

  // The widget: data, not a frame. Mini draws it on the Dashboard and in the sidebar.
  async "__NS__.widget.v1"(_input, ctx) {
    const open = inOrder(await store(ctx).all()).filter((it) => !it.done);
    const add = { id: "__NS__.add.v1", label: "Add an item", field: "title", done: "Added" };
    if (!open.length) return { kind: "empty", title: "__TITLE__", empty: { text: "Nothing open. Add your next item." }, add };
    return {
      kind: "list",
      title: "__TITLE__",
      value: open.length, // the whole count: Mini writes "+4 more" when it is over what `items` holds
      items: open.slice(0, 8).map((it) => ({
        id: it.id,
        title: it.title,
        ...(it.note ? { subtitle: it.note.split("\n")[0].slice(0, 120) } : {}),
        action: { id: "__NS__.update.v1", label: "Done", icon: "check", input: { id: it.id, done: true }, done: "Marked as done", undo: { id: "__NS__.update.v1", input: { id: it.id, done: false } } },
      })),
      add,
    };
  },
__SURFACE_ACTIONS__});
