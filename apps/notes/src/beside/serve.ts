// The worker's half of "Take notes beside this" (model.ts): which note a page or PDF writes into, an add to it, and its Undo.
// The Browser and the Reader ask, for the person who pressed; what was chosen for which page is private, so an agent's run, any
// other app and an unknown caller hear that nothing is chosen, and can add nothing by this way. The Browser hears of pages and
// the Reader of PDFs only. The write itself is `notes.update.v1`, so History, the sidebar and an open Notes pane follow.
import type { WorkerCtx } from "@mini/sdk/worker";
import { agentsOnlyRead, isTrashed, titleOf, type Note } from "../core";
import { BESIDE_KEY, BESIDE_UNDO_KEY, addPassage, notebookFor, notebooksOf, readingOf, takeOut, undoRecordOf, withNotebook, type Notebook } from "./model";

export interface BesideNote { id: string; title: string; /** Who else reads it: a team's or a project's name. */ team?: string }
export interface BesideFindOutput { keys: string[]; note?: BesideNote }
/**
 * `added`; `there`: the note has these words from this place; `view`: it is a team's note, which Notes' own view writes;
 * `none`: no note is chosen, or it is gone; `closed`: the note is marked so that other apps only read it.
 */
export interface BesideAddOutput { status: "added" | "there" | "view" | "none" | "closed"; note?: BesideNote; undo?: string }

export interface BesideStore {
  read(id: string): Promise<Note | null>;
  /** Writes only when the note is still as it was read; answers false when it changed. */
  write(note: Note, text: string): Promise<boolean>;
}

const PLACES: Record<string, string> = { "dev.mini.browser": "page:", "dev.mini.reader": "document:" };
/** What a caller may hear of: the start of the keys, "" for all of them, null for none. */
export function hears(ctx: Pick<WorkerCtx, "actor" | "task">): string | null {
  const a = ctx.actor as { kind?: string; appId?: string } | undefined;
  if (typeof ctx.task === "string" && ctx.task) return null;
  return a?.kind === "user" ? "" : a?.kind === "app" ? (a.appId === "dev.mini.notes" ? "" : PLACES[a.appId ?? ""] ?? null) : null;
}

const readKey = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
const project = (ctx: WorkerCtx): string | undefined => (ctx.context as { project?: string } | undefined)?.project || undefined;
/** Choices of another project of this workspace are not about what is open here. */
const here = (ctx: WorkerCtx, n: Notebook): boolean => !n.room || n.project === project(ctx);
const named = (n: Notebook, title = n.title): BesideNote => ({ id: n.noteId, title: title || "Untitled", ...(n.team ? { team: n.team } : {}) });

/** The pages or PDFs that have a note, by key; with `key`, that one's note as it is now. */
export async function findBeside(input: { key?: unknown } | undefined, ctx: WorkerCtx, store: BesideStore): Promise<BesideFindOutput> {
  const may = hears(ctx);
  if (may === null) return { keys: [] };
  const all = notebooksOf(await readKey(ctx, BESIDE_KEY)).filter((n) => n.key.startsWith(may) && here(ctx, n));
  const keys = all.map((n) => n.key), one = typeof input?.key === "string" ? notebookFor(all, input.key) : undefined;
  if (!one) return { keys };
  if (one.room) return { keys, note: named(one) };
  const note = await store.read(one.noteId);
  // In Trash or gone: nothing to add to. The choice stays, for a note that is restored.
  return note && !isTrashed(note) ? { keys, note: named(one, titleOf(note.text)) } : { keys };
}

const ATTEMPTS = 4;
export async function addBeside(input: { reading?: unknown; text?: unknown } | undefined, ctx: WorkerCtx, store: BesideStore): Promise<BesideAddOutput> {
  const may = hears(ctx), reading = readingOf(input?.reading);
  if (may === null || !reading?.key.startsWith(may)) throw Object.assign(new Error("These words cannot be added from here."), { code: "forbidden" });
  const all = notebooksOf(await readKey(ctx, BESIDE_KEY)).filter((n) => here(ctx, n)), one = notebookFor(all, reading.key);
  if (!one) return { status: "none" };
  if (one.room) return { status: "view", note: named(one) };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const cur = await store.read(one.noteId);
    if (!cur || isTrashed(cur)) return { status: "none" };
    const note = named(one, titleOf(cur.text));
    // The person's mark on the note holds for every other app, also when the person pressed there.
    if (agentsOnlyRead(cur)) return { status: "closed", note };
    const put = addPassage(cur.text, reading, input?.text, false);
    if (!put) return { status: "there", note };
    if (!await store.write(cur, put.text)) continue;
    const id = `b${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    await ctx.cap("storage.kv", "set", { key: BESIDE_UNDO_KEY, value: { id, noteId: one.noteId, ...put.landed } });
    if (one.made) await remember(ctx, { ...one, made: undefined });
    return { status: "added", note, undo: id };
  }
  throw new Error("The note kept changing, so nothing was added. Try again.");
}

async function remember(ctx: WorkerCtx, n: Notebook): Promise<void> {
  await ctx.cap("storage.kv", "set", { key: BESIDE_KEY, value: withNotebook(notebooksOf(await readKey(ctx, BESIDE_KEY)), JSON.parse(JSON.stringify(n)) as Notebook) });
}

/** Takes the last add back out, only while it still reads as it was put in. */
export async function undoBeside(input: { id?: unknown } | undefined, ctx: WorkerCtx, store: BesideStore): Promise<{ removed: boolean }> {
  if (hears(ctx) === null) return { removed: false };
  const was = undoRecordOf(await readKey(ctx, BESIDE_UNDO_KEY));
  if (!was || was.id !== input?.id) return { removed: false };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const cur = await store.read(was.noteId);
    const text = cur && !isTrashed(cur) && !agentsOnlyRead(cur) ? takeOut(cur.text, was) : null;
    if (!cur || text === null) return { removed: false };
    if (!await store.write(cur, text)) continue;
    await ctx.cap("storage.kv", "delete", { key: BESIDE_UNDO_KEY });
    return { removed: true };
  }
  return { removed: false };
}
