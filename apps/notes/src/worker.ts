// Headless implementation of the Notes actions. Runs in the host's QuickJS runtime, so the agent, the CLI,
// external agents and this app's own UI all go through the same code. Storage is `storage.kv`, one key per note.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, NotesActions, Note, REV_PREFIX, Revision, captureText, clampLimit, isTrashed, liveNotes, trashedNotes, pinnedWidget, recentWidget, newId, recordRevision, requireId, requireRevisionId, requireText, revisionView, searchNotes, sidebarEntries, sortNotes, view } from "./core";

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
  /** Everything not in Trash: what lists, search, widgets and the sidebar read. */
  live: async (ctx: WorkerCtx): Promise<Note[]> => liveNotes(await kv.all(ctx)),
};

/** Each note's earlier versions: one key per note, a bounded list, guarded like the note itself. */
const revs = {
  get: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<Revision[]> => {
    const r = await ctx.cap<{ value?: Revision[] | null }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: REV_PREFIX + id, expectedWorkspace });
    return Array.isArray(r?.value) ? r.value : [];
  },
  set: (ctx: WorkerCtx, id: string, list: Revision[], expectedWorkspace?: string) => ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: REV_PREFIX + id, value: list, expectedWorkspace }),
  /** Set the old text aside before it is overwritten. Never fails the save: history is a convenience, the note is the data. */
  async keep(ctx: WorkerCtx, prev: Note, nextText: string, expectedWorkspace?: string, force = false) {
    try {
      const next = recordRevision(await revs.get(ctx, prev.id, expectedWorkspace), prev, nextText, Date.now(), { force });
      if (next) await revs.set(ctx, prev.id, next, expectedWorkspace);
    } catch (e) { ctx.log("revision not kept", String((e as Error)?.message ?? e)); }
  },
};

const IN_TRASH = "That note is in Trash. Restore it to change it.";

/** Keep Mini's sidebar showing the pinned notes. Never fails the action: the sidebar is a view, not the data. */
async function publishPinned(ctx: WorkerCtx) {
  try { await ctx.cap("shell.sidebar", "set", { entries: sidebarEntries(await kv.live(ctx)) }); } catch (e) { ctx.log("sidebar not updated", String((e as Error)?.message ?? e)); }
}

export default defineWorker<NotesActions>({
  async "notes.create.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    // A capture (an intent with a source) keeps where it came from as a citation footer.
    const text = requireText(captureText(requireText(input?.text), { url: input.url, title: input.sourceTitle, app: input.app }));
    const now = Date.now();
    const note: Note = { id: newId(now), text, pinned: input.pinned === true, createdAt: now, updatedAt: now };
    await kv.set(ctx, note, input.expectedWorkspace);
    ctx.log("created", note.id);
    if (note.pinned) await publishPinned(ctx);
    return { id: note.id, note: view(note) };
  },

  async "notes.list.v1"(input, ctx) {
    const limit = clampLimit(input?.limit, 200, 500);
    let notes = await kv.live(ctx);
    if (input?.pinned === true) notes = notes.filter((n) => n.pinned);
    const by = ctx.settings?.sort === "title" ? "title" : "recent";
    return { notes: sortNotes(notes, by).slice(0, limit).map(view) };
  },

  async "notes.search.v1"(input, ctx) {
    if (typeof input?.query !== "string") throw new Error('"query" must be a string');
    return { notes: searchNotes(await kv.live(ctx), input.query, clampLimit(input.limit, 50, 200)) };
  },

  async "notes.update.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw new Error(`No note with id ${id}`);
    if (isTrashed(cur)) throw new Error(IN_TRASH);
    const next: Note = { ...cur };
    if (input.text !== undefined) next.text = requireText(input.text);
    if (input.pinned !== undefined) next.pinned = input.pinned === true;
    if (next.text !== cur.text || next.pinned !== cur.pinned) {
      if (next.text !== cur.text) await revs.keep(ctx, cur, next.text, input.expectedWorkspace);
      next.updatedAt = Date.now();
      await kv.set(ctx, next, input.expectedWorkspace);
      if (next.pinned || cur.pinned) await publishPinned(ctx);
    }
    return { note: view(next) };
  },

  async "notes.widget.pinned.v1"(input, ctx) {
    return pinnedWidget(await kv.live(ctx), clampLimit(input?.limit, 5, 20));
  },

  async "notes.widget.recent.v1"(input, ctx) {
    return recentWidget(await kv.live(ctx), clampLimit(input?.limit, 5, 20));
  },

  async "notes.revisions.list.v1"(input, ctx) {
    const id = requireId(input?.id);
    if (!await kv.get(ctx, id)) throw new Error(`No note with id ${id}`);
    return { revisions: (await revs.get(ctx, id)).slice().reverse().map(revisionView) };
  },

  async "notes.revisions.restore.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const revisionId = requireRevisionId(input?.revisionId);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw new Error(`No note with id ${id}`);
    if (isTrashed(cur)) throw new Error(IN_TRASH);
    const rev = (await revs.get(ctx, id, input.expectedWorkspace)).find((r) => r.id === revisionId);
    if (!rev) throw new Error("That revision is no longer kept. Notes keeps the last 10 versions of each note.");
    if (rev.text === cur.text) return { note: view(cur), restored: false };
    // the text being replaced becomes a revision too, so a restore can itself be undone
    await revs.keep(ctx, cur, rev.text, input.expectedWorkspace, true);
    const next: Note = { ...cur, text: rev.text, updatedAt: Date.now() };
    await kv.set(ctx, next, input.expectedWorkspace);
    ctx.log("restored revision", id, revisionId);
    if (next.pinned) await publishPinned(ctx);
    return { note: view(next), restored: true };
  },

  async "notes.delete.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) return { deleted: false };
    if (input.permanent !== true) {
      // Deleting moves the note to Trash. A note already there is not deleted again: only `permanent` removes it for good.
      if (isTrashed(cur)) return { deleted: false };
      await kv.set(ctx, { ...cur, trashedAt: Date.now() }, input.expectedWorkspace);
      ctx.log("trashed", id);
      if (cur.pinned) await publishPinned(ctx);
      return { deleted: true };
    }
    await ctx.cap("storage.kv", input.expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key: KEY_PREFIX + id, expectedWorkspace: input.expectedWorkspace });
    try { await ctx.cap("storage.kv", input.expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key: REV_PREFIX + id, expectedWorkspace: input.expectedWorkspace }); }
    catch (e) { ctx.log("revisions not removed", String((e as Error)?.message ?? e)); }
    ctx.log("deleted", id);
    if (cur.pinned && !isTrashed(cur)) await publishPinned(ctx);
    return { deleted: true };
  },

  async "notes.restore.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw new Error(`No note with id ${id}. It may have been deleted permanently.`);
    if (!isTrashed(cur)) return { note: view(cur), restored: false };
    // Everything else comes back as it was: text, pin, history and the time it was last edited.
    const { trashedAt: _trashedAt, ...next } = cur;
    await kv.set(ctx, next, input.expectedWorkspace);
    ctx.log("restored", id);
    if (next.pinned) await publishPinned(ctx);
    return { note: view(next), restored: true };
  },

  async "notes.trash.list.v1"(input, ctx) {
    return { notes: trashedNotes(await kv.all(ctx)).slice(0, clampLimit(input?.limit, 200, 500)).map(view) };
  },
});
