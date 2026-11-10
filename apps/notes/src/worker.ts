// Headless implementation of the Notes actions. Runs in the host's QuickJS runtime, so the agent, the CLI,
// external agents and this app's own UI all go through the same code. Storage is `storage.kv`, one key per note.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, NotesActions, Note, clampLimit, pinnedWidget, recentWidget, newId, requireId, requireText, searchNotes, sidebarEntries, sortNotes, view } from "./core";

const kv = {
  get: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<Note | null> => {
    const r = await ctx.cap<{ value?: Note | null }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: KEY_PREFIX + id, expectedWorkspace });
    return r?.value ?? null;
  },
  set: (ctx: WorkerCtx, n: Note, expectedWorkspace?: string) => ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: KEY_PREFIX + n.id, value: n, expectedWorkspace }),
  all: async (ctx: WorkerCtx): Promise<Note[]> => {
    const r = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: KEY_PREFIX });
    const got = await Promise.all((r?.keys ?? []).map((k) => kv.get(ctx, k.slice(KEY_PREFIX.length))));
    return got.filter((n): n is Note => !!n);
  },
};

/** Keep Mini's sidebar showing the pinned notes. Never fails the action: the sidebar is a view, not the data. */
async function publishPinned(ctx: WorkerCtx) {
  try { await ctx.cap("shell.sidebar", "set", { entries: sidebarEntries(await kv.all(ctx)) }); } catch (e) { ctx.log("sidebar not updated", String((e as Error)?.message ?? e)); }
}

export default defineWorker<NotesActions>({
  async "notes.create.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const text = requireText(input?.text);
    const now = Date.now();
    const note: Note = { id: newId(now), text, pinned: input.pinned === true, createdAt: now, updatedAt: now };
    await kv.set(ctx, note, input.expectedWorkspace);
    ctx.log("created", note.id);
    if (note.pinned) await publishPinned(ctx);
    return { id: note.id, note: view(note) };
  },

  async "notes.list.v1"(input, ctx) {
    const limit = clampLimit(input?.limit, 200, 500);
    let notes = await kv.all(ctx);
    if (input?.pinned === true) notes = notes.filter((n) => n.pinned);
    const by = ctx.settings?.sort === "title" ? "title" : "recent";
    return { notes: sortNotes(notes, by).slice(0, limit).map(view) };
  },

  async "notes.search.v1"(input, ctx) {
    if (typeof input?.query !== "string") throw new Error('"query" must be a string');
    return { notes: searchNotes(await kv.all(ctx), input.query, clampLimit(input.limit, 50, 200)) };
  },

  async "notes.update.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw new Error(`No note with id ${id}`);
    const next: Note = { ...cur };
    if (input.text !== undefined) next.text = requireText(input.text);
    if (input.pinned !== undefined) next.pinned = input.pinned === true;
    if (next.text !== cur.text || next.pinned !== cur.pinned) {
      next.updatedAt = Date.now();
      await kv.set(ctx, next, input.expectedWorkspace);
      if (next.pinned || cur.pinned) await publishPinned(ctx);
    }
    return { note: view(next) };
  },

  async "notes.widget.pinned.v1"(input, ctx) {
    return pinnedWidget(await kv.all(ctx), clampLimit(input?.limit, 5, 20));
  },

  async "notes.widget.recent.v1"(input, ctx) {
    return recentWidget(await kv.all(ctx), clampLimit(input?.limit, 5, 20));
  },

  async "notes.delete.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) return { deleted: false };
    await ctx.cap("storage.kv", input.expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key: KEY_PREFIX + id, expectedWorkspace: input.expectedWorkspace });
    ctx.log("deleted", id);
    if (cur.pinned) await publishPinned(ctx);
    return { deleted: true };
  },
});
