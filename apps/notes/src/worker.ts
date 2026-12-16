// Headless implementation of the Notes actions. Runs in the host's QuickJS runtime, so the agent, the CLI,
// external agents and this app's own UI all go through the same code. Storage is `storage.kv`, one key per note.
import { defineWorker, indexedDocumentList, indexedSearchKeys } from "@mini/sdk/worker";
import type { DocumentFacet, DocumentOrder, WorkerCtx } from "@mini/sdk/worker";
import { APP_ID, KEY_PREFIX, byAgent, stampWriter, type NoteSource, type NotesActions, type Note, type NoteKind, NOTE_KINDS, kindOf, optionalKind, withKind, safeUrl, REV_PREFIX, type Revision, type SearchHit, captureText, clampLimit, isTrashed, liveNotes, noteOrder, trashOrder, trashedNotes, pinnedWidget, recentWidget, recentEntries, RECENT_WINDOW, newId, recordRevision, requireId, requireRevisionId, requireText, revisionView, searchNotes, searchRanker, sidebarEntries, sortNotes, titleOf, view, words, CHANGED_SINCE, undoCreate, undoRestore, undoText, undoTrash } from "./core";
import { morePlaceStates, placesKey, placeStateOf, spotKey } from "./place";
import { heldKey } from "./baton";
import { KIN_SOURCE_FIELD, kinCitedPage, kinSourceOf } from "@mini/types";
import { relayedSource } from "./capture/relay";
import { aboutLookup, aboutTerms } from "./about/match";
import { aboutSource } from "./about/source";
import { FOLDERS_KEY, addFolder, changeFolder, dropFolder, folderOf, folderTree, inFolder, readFolders, requireFolder, requireFolderId, withDescendants, type Folder, type FolderView } from "./folders";
import { MAX_IMAGE_BYTES, MAX_NOTE_IMAGES, base64Bytes, checkImage, imageKey, imageMarkdown, imagePrefix, imageRefs, newImageId, readImage, requireImageId, type StoredImage } from "./images";
import { IMPORT_MAX_FILES, SKIP_REASON, exportFormat, exportNote, readMarkdownFile, sameTextKey, type ImportReport, type SkippedFile } from "./portable";

/** Keys per `getMany`. A note holds up to 200k characters, so a batch stays a few MB at worst. */
const MANY_BATCH = 16;
/** `getMany` batches in flight once the first has shown the host has it. */
const MANY_CONCURRENCY = 2;
/** One-key `get`s in flight on hosts without `getMany`. */
const GET_CONCURRENCY = 8;
/**
 * Notes a search reads at once, and a list, a widget or the sidebar while the index cannot answer: about 13 MB of
 * text if each note is full length and uses two bytes per character.
 */
const SEARCH_WINDOW = MANY_BATCH * MANY_CONCURRENCY;
/** Times a search or a list reads the library before giving up on notes that keep changing under it. */
const SEARCH_ATTEMPTS = 2;

/** The host lacks the operation (an older host, or a test double): the only error a read may fall back from. */
const unsupported = (e: unknown) => /has no operation|unknown op/i.test(String((e as Error)?.message ?? e));

/** Run `fn` over `items` with at most `limit` in flight; the first failure stops new work and rejects. */
async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const run = async () => {
    while (!failed && next < items.length) {
      const item = items[next++];
      try { await fn(item); } catch (e) { failed = true; throw e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

/**
 * The stored values of `keys` (full storage keys), by `getMany` in small batches, or one `get` at a time on hosts
 * without it. A key that is gone by now is absent from the result. A reply that names nothing is not taken as
 * "all deleted": those keys are read one by one.
 */
const readMany = (ctx: WorkerCtx, keys: string[]): Promise<Map<string, unknown>> => manyReader(ctx)(keys);

/** `readMany` for a caller that reads in several rounds: what the first batch showed about the host holds for the later ones. */
function manyReader(ctx: WorkerCtx): (keys: string[]) => Promise<Map<string, unknown>> {
  let many = true;
  let probed = false;
  return async (keys) => {
    const found = new Map<string, unknown>();
    const oneByOne: string[] = [];
    const batch = async (b: string[]) => {
      if (!many) { oneByOne.push(...b); return; }
      let values: unknown;
      try {
        values = (await ctx.cap<{ values?: unknown }>("storage.kv", "getMany", { keys: b }))?.values;
      } catch (e) {
        if (!unsupported(e)) throw e;
        many = false;
        oneByOne.push(...b);
        return;
      }
      if (Array.isArray(values)) b.forEach((k, i) => { if (values[i] != null) found.set(k, values[i]); });
      else if (values && typeof values === "object") for (const k of b) { const v = (values as Record<string, unknown>)[k]; if (v != null) found.set(k, v); }
      else oneByOne.push(...b);
    };
    const batches: string[][] = [];
    for (let i = 0; i < keys.length; i += MANY_BATCH) batches.push(keys.slice(i, i + MANY_BATCH));
    if (!probed) {
      const head = batches.shift();
      if (head) { await batch(head); probed = true; }
    }
    await pool(batches, MANY_CONCURRENCY, batch);
    await pool(oneByOne, GET_CONCURRENCY, async (key) => {
      const v = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
      if (v != null) found.set(key, v);
    });
    return found;
  };
}

type Row = { key: string; value: unknown };

/**
 * The first `limit` notes in key order by one `getPrefix`; `whole` when the reply came back short of `limit`, so it
 * is the entire library. A host without the operation gives no rows; any other storage error rejects.
 */
async function firstPage(ctx: WorkerCtx, limit: number): Promise<{ rows: Row[]; whole: boolean }> {
  try {
    const r = await ctx.cap<{ entries?: Row[] }>("storage.kv", "getPrefix", { prefix: KEY_PREFIX, limit });
    if (r && Array.isArray(r.entries)) return { rows: r.entries, whole: r.entries.length < limit };
  } catch (e) { if (!unsupported(e)) throw e; }
  return { rows: [], whole: false };
}

/** Every note key, sorted, as `list` names them. */
async function listKeys(ctx: WorkerCtx): Promise<string[]> {
  const r = await ctx.cap<{ keys?: unknown }>("storage.kv", "list", { prefix: KEY_PREFIX });
  if (!Array.isArray(r?.keys)) throw new Error("Notes could not be read: storage did not list its keys.");
  return r.keys.filter((k): k is string => typeof k === "string");
}

const isNote = (n: unknown): n is Note => !!n;
/** Whether a note passes a `kind` filter: any note when none was asked for. */
const ofKind = (n: Note, kind: NoteKind | undefined): boolean => kind === undefined || kindOf(n) === kind;

/**
 * A `kind` filter as the index takes it. The index keeps each note's stored `kind` string and nothing else, so a
 * plain note, which stores none (or one this version does not know), is asked for as "none of the other kinds":
 * that is `kindOf`'s own rule.
 */
const facetOf = (kind: NoteKind | undefined): DocumentFacet | undefined =>
  kind === undefined ? undefined : kind === "note" ? { not: NOTE_KINDS.filter((k) => k !== "note") } : { is: kind };

/** Where a read of the library starts: every key in order, and the values the first reply already carried. */
type Opening = { keys: string[]; have: Map<string, unknown>; whole: boolean };

/**
 * One `getPrefix` for the first window, then `list` for every key unless that reply came back short and so was the
 * library. `whole` when the values in hand are every note: a library within one window, or a host that ignores
 * `limit` and has sent everything already. A host without `getPrefix` starts from the keys alone.
 */
async function opening(ctx: WorkerCtx): Promise<Opening> {
  const first = await firstPage(ctx, SEARCH_WINDOW);
  const have = new Map(first.rows.map(({ key, value }) => [key, value]));
  const keys = first.whole ? [...have.keys()] : await listKeys(ctx);
  return { keys, have, whole: first.whole || keys.every((k) => have.has(k)) };
}

/**
 * Every stored value in key order, a window at a time. `each` is given one window's rows and they are let go before
 * the next is read, so what is held does not grow with the library. A value the opening carried is not read again.
 */
async function eachWindow(read: ReturnType<typeof manyReader>, { keys, have }: Opening, each: (rows: Row[]) => void): Promise<void> {
  for (let i = 0; i < keys.length; i += SEARCH_WINDOW) {
    const window = keys.slice(i, i + SEARCH_WINDOW);
    const got = await read(window.filter((k) => !have.has(k)));
    // In key order, not in the order the replies came back: that is what keeps ties where a whole read puts them.
    each(window.map((key) => ({ key, value: have.has(key) ? have.get(key) : got.get(key) })));
    for (const k of window) have.delete(k);
  }
}

const kv = {
  get: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<Note | null> => {
    const r = await ctx.cap<{ value?: Note | null }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: KEY_PREFIX + id, expectedWorkspace });
    return r?.value ?? null;
  },
  set: (ctx: WorkerCtx, n: Note, expectedWorkspace?: string) => ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: KEY_PREFIX + n.id, value: n, expectedWorkspace }),
};

/** Which notes a list shows and in what order: the live ones by `recent` or `title`, or the ones in `trash`. */
type Listing = "recent" | "title" | "trash";

/**
 * What a list ranks a note by, kept in place of the note: its title when titles order the list, never its text.
 * `at` is its place in key order, which settles whatever the list's rule leaves equal.
 */
type Rank = { key: string; at: number; id: string; pinned: boolean; updatedAt: number; trashedAt?: number; title: string };

/** `sortNotes`' or `trashedNotes`' own comparison, on ranks. */
const rankOrder = (listing: Listing): ((a: Rank, b: Rank) => number) => (listing === "trash" ? trashOrder : noteOrder(listing, (r) => r.title));

/**
 * Fetch the indexed rows in order. The full list breaks a cutoff tie by id where the index does by key; a row
 * already says everything the list's rule asks, so the rows are put in the list's order first and only the listed
 * ones are read, however many notes tie at the cutoff. Widgets and the sidebar keep key order on ties. `undefined`
 * if the index cannot answer or a selected note changed ranks between the index lookup and the value read: the
 * library is then read a window at a time (`listNotes`, `newestLive`).
 *
 * With `kind`, the index is asked for the notes of that kind only, so `limit` and `total` count them alone. A host
 * whose index predates kinds does not answer that (`indexedDocumentList`), and a listed note that is no longer of
 * the kind is a changed row like any other.
 */
async function indexedLive(ctx: WorkerCtx, order: DocumentOrder, limit: number, ties: boolean, kind?: NoteKind): Promise<{ notes: Note[]; total: number } | undefined> {
  const page = await indexedDocumentList(ctx, order, limit, facetOf(kind));
  if (!page) return undefined;
  const listed = ties ? page.rows.map((row, at) => ({ ...row, at, id: row.key.slice(KEY_PREFIX.length), title: "" })).sort(rankOrder("recent")) : page.rows;
  const rows = listed.slice(0, limit);
  if (!rows.length) return { notes: [], total: page.total };
  const got = await readMany(ctx, rows.map((row) => row.key));
  const notes: Note[] = [];
  for (const row of rows) {
    const n = got.get(row.key) as Note | undefined;
    if (!n || n.id !== row.key.slice(KEY_PREFIX.length) || isTrashed(n)
        || n.pinned !== row.pinned || n.updatedAt !== row.updatedAt || !ofKind(n, kind)) return undefined;
    notes.push(n);
  }
  return { notes, total: page.total };
}

/**
 * What a widget or the sidebar shows when the index cannot answer: the `limit` most recently edited live notes
 * (pinned ones only when `pinnedOnly`), newest first, and how many such notes there are. The library is read one
 * window at a time in key order, and only the notes that would be shown are carried from one window to the next,
 * so what is held does not grow with the library. Equal edit times keep key order, as one stable sort of the whole
 * library would.
 */
async function newestLive(ctx: WorkerCtx, limit: number, pinnedOnly: boolean): Promise<{ notes: Note[]; total: number }> {
  let notes: Note[] = [];
  let total = 0;
  await eachWindow(manyReader(ctx), await opening(ctx), (rows) => {
    const fresh = rows.map((row) => row.value).filter((n): n is Note => isNote(n) && !isTrashed(n) && (!pinnedOnly || n.pinned));
    total += fresh.length;
    notes = [...notes, ...fresh].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
  });
  return { notes, total };
}

/**
 * The first `limit` notes of a list while the index cannot answer it (an older host, one whose index predates
 * kinds when a kind is asked for, a title sort, Trash, or a row that changed under the index): what `sortNotes` or
 * `trashedNotes` give over the whole library, without holding it. Each window is ranked and let go, and only the
 * ranks of the notes that would be listed are carried on; those notes are then read again, and only they. A
 * library within one window is answered from its one reply.
 *
 * A listed note that is gone by then, or has moved later in the order, means a note that was passed over may now
 * belong, so the library is ranked again; one that moved earlier is still listed, in its new place.
 *
 * The reply is not capped here. `limit` notes with more text than the worker or its result may hold still fail
 * with the host's own error, as they always did; no note outside the reply is held on the way to it.
 */
async function listNotes(ctx: WorkerCtx, listing: Listing, limit: number, pinnedOnly = false, kind?: NoteKind, within?: ReadonlySet<string>): Promise<Note[]> {
  const read = manyReader(ctx);
  // `kind` and the folder are part of what is shown, so `limit` counts only those notes, on every path below.
  const shown = (v: unknown): v is Note => isNote(v) && isTrashed(v) === (listing === "trash") && (!pinnedOnly || v.pinned) && ofKind(v, kind) && (!within || inFolder(v, within));
  const sorted = (notes: Note[]) => (listing === "trash" ? trashedNotes(notes) : sortNotes(notes, listing)).slice(0, limit);
  const order = rankOrder(listing);
  const rank = (key: string, at: number, n: Note): Rank => ({
    key, at, id: n.id, pinned: n.pinned, updatedAt: n.updatedAt, trashedAt: n.trashedAt,
    title: listing === "title" && typeof n.text === "string" ? titleOf(n.text) : "",
  });
  for (let attempt = 1; ; attempt++) {
    const from = await opening(ctx);
    if (from.whole) return sorted(from.keys.map((k) => from.have.get(k)).filter(shown));
    const picks: Rank[] = [];
    let at = 0;
    await eachWindow(read, from, (rows) => {
      for (const { key, value } of rows) {
        at++;
        if (!shown(value)) continue;
        const r = rank(key, at, value);
        // After every pick it does not come before: one it equals was met earlier in key order, and stays ahead.
        let lo = 0;
        let hi = picks.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          const there = picks[mid];
          if (there && order(r, there) < 0) hi = mid; else lo = mid + 1;
        }
        if (lo < limit) picks.splice(lo, 0, r);
        if (picks.length > limit) picks.pop();
      }
    });
    const got = await read(picks.map((p) => p.key));
    const notes: Note[] = [];
    // In key order, so `sorted` settles equal notes as it would over the whole library.
    for (const p of picks.sort((a, b) => a.at - b.at)) {
      const n = got.get(p.key);
      if (shown(n) && !(order(rank(p.key, p.at, n), p) > 0)) notes.push(n);
    }
    if (notes.length === picks.length) return sorted(notes);
    if (attempt === SEARCH_ATTEMPTS) throw new Error("Notes changed while they were being listed. List them again.");
  }
}

/**
 * Rank and verify native candidates, or use the same rule over the whole library while the index is unavailable.
 * A blank query reads nothing. When input takes more than a window, keep ranks for the best matches and fetch only
 * those notes for the reply. If a selected note changed between the reads, retry from the full set of keys.
 *
 * `kind` narrows the notes before they are ranked, so `limit` counts only matches of that kind on every path. The
 * index is asked for candidates of that kind; one that predates kinds answers with candidates of every kind. Both
 * are supersets, read and checked here like the rest.
 */
async function search(ctx: WorkerCtx, query: string, limit: number, kind?: NoteKind, within?: ReadonlySet<string>): Promise<SearchHit[]> {
  const terms = words(query);
  if (!terms.length) return [];
  const read = manyReader(ctx);
  // A folder narrows like a kind does: before the notes are ranked, so `limit` counts only the matches inside it.
  const here = (n: Note) => ofKind(n, kind) && (!within || inFolder(n, within));
  const among = (values: unknown[]) => searchNotes(liveNotes(values.filter(isNote)).filter(here), query, limit);
  let keys = await indexedSearchKeys(ctx, "notes", terms, undefined, facetOf(kind));
  const have = new Map<string, unknown>();
  if (keys !== undefined) {
    keys = keys.filter((key) => key.startsWith(KEY_PREFIX));
    if (keys.length <= SEARCH_WINDOW) {
      const values = await read(keys);
      return among(keys.map((key) => values.get(key)));
    }
  } else {
    const first = await firstPage(ctx, SEARCH_WINDOW);
    if (first.whole) return among(first.rows.map((e) => e.value));
    keys = await listKeys(ctx);
    for (const { key, value } of first.rows) have.set(key, value);
    // A host that ignores `limit`, or a library of exactly one window: nothing is left to read.
    if (keys.every((key) => have.has(key))) return among(keys.map((key) => have.get(key)));
  }
  for (let attempt = 1; ; attempt++) {
    const ranker = searchRanker(terms, limit);
    for (let i = 0; i < keys.length; i += SEARCH_WINDOW) {
      const window = keys.slice(i, i + SEARCH_WINDOW);
      const got = await read(window.filter((k) => !have.has(k)));
      for (const k of window) {
        const n = have.has(k) ? have.get(k) : got.get(k);
        have.delete(k);
        if (isNote(n) && !isTrashed(n) && here(n)) ranker.offer(k, n);
      }
    }
    have.clear();
    const hits: SearchHit[] = [];
    let changed = false;
    for (let i = 0; i < ranker.picks.length && !changed; i += SEARCH_WINDOW) {
      const picks = ranker.picks.slice(i, i + SEARCH_WINDOW);
      const got = await read(picks.map((p) => p.key));
      for (const p of picks) {
        const hit = ranker.confirm(p, got.get(p.key) as Note | undefined);
        // A note reclassified between the reads no longer belongs: rank again, as for any other change.
        if (!hit || !here(hit)) { changed = true; break; }
        hits.push(hit);
      }
    }
    if (!changed) return hits;
    if (attempt === SEARCH_ATTEMPTS) throw new Error("Notes changed while they were being searched. Search again.");
    keys = await listKeys(ctx);
  }
}

/** Each note's earlier versions: one key per note, a bounded list, guarded like the note itself. */
const revs = {
  get: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<Revision[]> => {
    const r = await ctx.cap<{ value?: Revision[] | null }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: REV_PREFIX + id, expectedWorkspace });
    return Array.isArray(r?.value) ? r.value : [];
  },
  set: (ctx: WorkerCtx, id: string, list: Revision[], expectedWorkspace?: string) => ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: REV_PREFIX + id, value: list, expectedWorkspace }),
  /**
   * Set the old text aside before it is overwritten. Ordinary edits can save if history fails. A restore must be
   * reversible. `always` keeps it however recently the last one was kept, without failing the edit (Baton: an agent's text).
   * Answers the versions as they stand afterwards (for the change's undo), or null when they could not be read or kept.
   */
  async keep(ctx: WorkerCtx, prev: Note, nextText: string, expectedWorkspace?: string, force = false, always = false): Promise<Revision[] | null> {
    try {
      const list = await revs.get(ctx, prev.id, expectedWorkspace);
      const next = recordRevision(list, prev, nextText, Date.now(), { force: force || always });
      if (next) await revs.set(ctx, prev.id, next, expectedWorkspace);
      return next ?? list;
    } catch (e) {
      ctx.log("revision not kept", String((e as Error)?.message ?? e));
      if (force) throw new Error("Could not keep the current text in version history.");
      return null;
    }
  },
};

/**
 * The one app whose capture names the entry it came from (Kin `cites`): Mini's Browser, whose "Save page to Notes" and "Save
 * selection to Notes" send `create.note` with the tab's sidebar id (apps/browser/src/core/kinCited.ts). Notes knows what a tab
 * id is and the shell can draw and reopen a closed one; any other sender's id would be a guess about another app's rows.
 */
export const CAPTURE_SOURCE_APP = "dev.mini.browser";

/**
 * The source a capture may keep (CONTRACT § 3.4 `kinFrom`): only when the host delivered it from the Browser
 * (`actor.kind === "app"` with `actor.appId` the Browser's, which the host sets to the sender, as it does for an `open.url`
 * the Browser trusts in apps/browser/src/core/kinOpened.ts) and the data named an entry id. The sender is never taken from the
 * data. An agent (`makerOf`), a person, another app or Notes itself names none, and an id the host's rule refuses
 * (`kinSourceOf`) is dropped, so a capture never fails over it. With the id, `kinPage` (the page the tab showed, origin and
 * path) is kept as `page` under the same conditions, checked as the host checks a `cites` link's page (`kinCitedPage`: an
 * http(s) address, any query or fragment cut, at most 2048 bytes); a bad one is dropped and the source kept without it.
 */
export function captureSource(kinFrom: unknown, actor: unknown, kinPage?: unknown): NoteSource | undefined {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  if (a?.kind !== "app" || typeof a.appId !== "string" || a.appId.trim() !== CAPTURE_SOURCE_APP) return undefined;
  const link = kinSourceOf({ intent: "create.note", data: { [KIN_SOURCE_FIELD]: kinFrom }, from: a.appId });
  if (link?.appId !== CAPTURE_SOURCE_APP) return undefined;
  const page = kinCitedPage(kinPage);
  return page ? { appId: link.appId, id: link.id, page } : { appId: link.appId, id: link.id };
}

/**
 * The chat a note an agent run creates was made by (Kin `made`): only when the host delivered the call from an agent run
 * (`actor.kind === "agent"`, with the app the host stamped) and `kinFrom` named an entry id of that app. Mini's Agent fills
 * it in from its guard with the run's own chat, never from what the model wrote; the app is never taken from the data. A
 * person, another app (a capture, `captureSource`) or Notes itself names none, and an id the host's rule refuses is dropped,
 * so a create never fails over it. The same rule as the Browser's `found` tabs (apps/browser/src/core/kinFound.ts).
 */
export function makerOf(kinFrom: unknown, actor: unknown): NoteSource | undefined {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  if (a?.kind !== "agent" || typeof a.appId !== "string" || a.appId.trim() === APP_ID || typeof kinFrom !== "string") return undefined;
  const link = kinSourceOf({ [KIN_SOURCE_FIELD]: { id: kinFrom, appId: a.appId } });
  return link?.appId ? { appId: link.appId, id: link.id } : undefined;
}

/**
 * The note a new note is a copy of (Kin `forked`): only when Notes itself made the call (its own view answering Passing paper's
 * Copy, `actor` the app the host stamped as Notes) and `forkOf` names a note of this workspace that is not in Trash. A person,
 * another app or an agent names none (an agent may not even pass the key: the manifest does not declare it), and a note that
 * is not there is dropped, so a create never fails over it.
 */
export async function forkedFromOf(ctx: WorkerCtx, forkOf: unknown, expectedWorkspace?: string): Promise<string | undefined> {
  return (await forkOriginal(ctx, forkOf, expectedWorkspace))?.id;
}

/** The note `forkedFromOf` names, as stored: a copy also keeps its `kind`. */
async function forkOriginal(ctx: WorkerCtx, forkOf: unknown, expectedWorkspace?: string): Promise<Note | undefined> {
  const a = ctx.actor as { kind?: unknown; appId?: unknown } | null | undefined;
  if (a?.kind !== "app" || a.appId !== APP_ID || typeof forkOf !== "string" || !/^n_[a-z0-9]{1,40}$/.test(forkOf)) return undefined;
  const original = await kv.get(ctx, forkOf, expectedWorkspace).catch(() => null);
  return original && original.id === forkOf && !isTrashed(original) ? original : undefined;
}

const WS_CHANGED = "Workspace changed; return to the original workspace to save.";

/** Every folder of this workspace (folders.ts): one small stored list, guarded like a note. */
const folderStore = {
  get: async (ctx: WorkerCtx, expectedWorkspace?: string): Promise<Folder[]> =>
    readFolders((await ctx.cap<{ value?: unknown }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: FOLDERS_KEY, expectedWorkspace }))?.value),
  set: (ctx: WorkerCtx, folders: Folder[], expectedWorkspace?: string) =>
    ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: FOLDERS_KEY, value: folders, expectedWorkspace }),
  /**
   * Read the list, change it with `fn` and write it, as one step against any other writer (another window, an agent): the
   * write is a compare-and-set on the value that was read, and when the list changed meanwhile it is read and changed again,
   * so `fn`'s rules always meet the list as it is. `write: false` from `fn` writes nothing. A host without the conditional
   * write saves as before (the last writer wins there).
   */
  async change<T extends { folders: Folder[]; write?: boolean }>(ctx: WorkerCtx, expectedWorkspace: string | undefined, fn: (folders: Folder[]) => T): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const raw = (await ctx.cap<{ value?: unknown }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: FOLDERS_KEY, expectedWorkspace }))?.value;
      const out = fn(readFolders(raw));
      if (out.write === false) return out;
      let swapped: boolean | undefined;
      try {
        swapped = (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
          expectedWorkspace: expectedWorkspace ?? ctx.context.workspace,
          checks: { [FOLDERS_KEY]: raw === null || raw === undefined ? { present: false } : { present: true, value: raw } },
          entries: { [FOLDERS_KEY]: out.folders },
        }))?.swapped === true;
      } catch (e) {
        if (!unsupported(e)) throw e;
        await folderStore.set(ctx, out.folders, expectedWorkspace);
        return out;
      }
      if (swapped) return out;
      if (attempt >= 8) throw new Error("The folders kept changing while this was saved. Try again.");
    }
  },
};

const folderView = (folders: readonly Folder[], id: string): FolderView => {
  const f = folderTree(folders).find((x) => x.id === id);
  if (!f) throw new Error("That folder is no longer there.");
  return f;
};

/** The folder a list or a search was narrowed to, with the folders inside it; undefined when none was asked for. */
async function folderScope(ctx: WorkerCtx, folder: unknown): Promise<ReadonlySet<string> | undefined> {
  if (folder === undefined || folder === null) return undefined;
  const id = requireFolderId(folder, "folder");
  const folders = await folderStore.get(ctx);
  requireFolder(folders, id);
  return withDescendants(folders, id);
}

/** `note` as it is stored in `folder`: a note in no folder carries no `folder` key at all. */
function withFolder(note: Note, folder: string | undefined): Note {
  if (folder !== undefined) return { ...note, folder };
  const { folder: _none, ...rest } = note;
  return rest;
}

/** The keys of the images kept with a note (images.ts). */
async function imageKeysOf(ctx: WorkerCtx, noteId: string, expectedWorkspace?: string): Promise<string[]> {
  const r = await ctx.cap<{ keys?: unknown }>("storage.kv", expectedWorkspace === undefined ? "list" : "listGuarded", { prefix: imagePrefix(noteId), expectedWorkspace });
  return Array.isArray(r?.keys) ? r.keys.filter((k): k is string => typeof k === "string") : [];
}

/** A note deleted for good takes its images with it. Never fails the delete: what is left is only unreachable bytes, and is logged. */
async function forgetImages(ctx: WorkerCtx, noteId: string, expectedWorkspace?: string) {
  try {
    for (const key of await imageKeysOf(ctx, noteId, expectedWorkspace)) {
      await ctx.cap("storage.kv", expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key, expectedWorkspace });
    }
  } catch (e) { ctx.log("images not removed", String((e as Error)?.message ?? e)); }
}

/**
 * A copy of a note keeps the images its text names: an image lives under its note's id (images.ts), so each one is written
 * again under the copy's. Only what a note may keep: an image of a kind and size Notes keeps, and no more than a note holds.
 * Never fails the copy: an image that could not be read or written is only missing from the copy, and is logged.
 */
async function copyImages(ctx: WorkerCtx, from: string, to: string, text: string, expectedWorkspace?: string) {
  const guarded = expectedWorkspace !== undefined;
  let kept = 0;
  try {
    for (const imageId of imageRefs(text)) {
      if (kept >= MAX_NOTE_IMAGES) break;
      const image = readImage((await ctx.cap<{ value?: unknown }>("storage.kv", guarded ? "getGuarded" : "get", { key: imageKey(from, imageId), expectedWorkspace }))?.value);
      const bytes = image ? base64Bytes(image.data) : -1;
      if (!image || bytes <= 0 || bytes > MAX_IMAGE_BYTES) continue;
      await ctx.cap("storage.kv", guarded ? "setGuarded" : "set", { key: imageKey(to, imageId), value: image, expectedWorkspace });
      kept++;
    }
  } catch (e) { ctx.log("images not copied", from, to, String((e as Error)?.message ?? e)); }
}

const IN_TRASH = "That note is in Trash. Restore it to change it.";
/** Entries `sidebarEntries` keeps. */
const SIDEBAR_LIMIT = 50;

/** Drop a note's kept spot and its more places (place.ts). Never fails the action: a stale spot is only ever read to say "moved". */
async function forgetSpot(ctx: WorkerCtx, id: string) {
  try { await ctx.cap("storage.kv", "delete", { key: spotKey(id) }); } catch (e) { ctx.log("spot not removed", String((e as Error)?.message ?? e)); }
  try { await ctx.cap("storage.kv", "delete", { key: placesKey(id) }); } catch (e) { ctx.log("places not removed", String((e as Error)?.message ?? e)); }
}

/** Baton (labs): a note deleted for good takes the Agent's edits its pane was holding with it. */
async function forgetHeld(ctx: WorkerCtx, id: string) {
  try { await ctx.cap("storage.kv", "delete", { key: heldKey(id) }); } catch (e) { ctx.log("held edits not removed", String((e as Error)?.message ?? e)); }
}

/**
 * Keep Mini's sidebar showing the pinned notes, then a handful of recently edited ones (titles only, flow TAB-30). Called
 * after every change to a note, so the rows follow the list. Never fails the action: the sidebar is a view, not the data.
 */
async function publishSidebar(ctx: WorkerCtx) {
  try {
    const pinned = (await indexedLive(ctx, "pinnedOnly", SIDEBAR_LIMIT, false)) ?? (await newestLive(ctx, SIDEBAR_LIMIT, true));
    const shown = pinned.notes.filter((n) => n.pinned);
    // Pins as places: each pinned note's kept spot (place.ts), read only to say whether it is still in the note.
    let spots = new Map<string, unknown>();
    try { spots = await readMany(ctx, shown.flatMap((n) => [spotKey(n.id), placesKey(n.id)])); } catch (e) { ctx.log("spots not read", String((e as Error)?.message ?? e)); }
    // The recent rows are a glance: if they cannot be read, the pinned rows still go out.
    let recent: Note[] = [];
    try { recent = ((await indexedLive(ctx, "updated", RECENT_WINDOW, false)) ?? (await newestLive(ctx, RECENT_WINDOW, false))).notes; } catch (e) { ctx.log("recent notes not read", String((e as Error)?.message ?? e)); }
    await ctx.cap("shell.sidebar", "set", {
      entries: [
        ...sidebarEntries(pinned.notes, (n) => placeStateOf(n.text, spots.get(spotKey(n.id))), (n) => morePlaceStates(titleOf(n.text), n.text, spots.get(placesKey(n.id)))),
        ...recentEntries(recent),
      ],
    });
  } catch (e) { ctx.log("sidebar not updated", String((e as Error)?.message ?? e)); }
}

export default defineWorker<NotesActions>({
  async "notes.create.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    // A capture (an intent with a source) keeps where it came from as a citation footer.
    const text = requireText(captureText(requireText(input?.text), { url: input.url, title: input.sourceTitle, app: input.app }));
    const asked = optionalKind(input?.kind);
    const now = Date.now();
    // Kin: a capture from another app keeps the entry it was saved from (ids only), when that app named one.
    // "Save to Notes": a capture the person saved from Notes' own sheet passes the Browser tab on (capture/relay.ts).
    const source = captureSource(input?.kinFrom, ctx.actor, input?.kinPage) ?? relayedSource(input?.kinSource, ctx.actor);
    // Kin: a note an agent run created keeps the chat that made it (ids only), when the run's guard named one.
    const madeBy = makerOf(input?.kinFrom, ctx.actor);
    // Kin: a copy Notes made for Passing paper keeps the note it was copied from (Notes' own id, only from Notes itself).
    const original = await forkOriginal(ctx, input?.forkOf, input.expectedWorkspace);
    const forkedFrom = original?.id;
    // What it is: the kind asked for; else a copy is what its original is; else a capture that names a web page (its
    // `url`, or the Browser tab it was saved from) is a clip; else a plain note, which stores no `kind` at all.
    const kind = asked ?? (original ? kindOf(original) : source || /^https?:/i.test(safeUrl(input.url) ?? "") ? "clip" : "note");
    // Filed at once when a folder is named; it must be one that is there.
    const folder = input.folder === undefined || input.folder === null ? undefined : requireFolder(await folderStore.get(ctx, input.expectedWorkspace), requireFolderId(input.folder, "folder")).id;
    const note = withKind<Note>({ id: newId(now), text, pinned: input.pinned === true, createdAt: now, updatedAt: now, ...(source ? { source } : {}), ...(madeBy ? { madeBy } : {}), ...(forkedFrom ? { forkedFrom } : {}), ...(folder ? { folder } : {}) }, kind);
    // "Kept about this": a note jotted in Notes' own panel about a chat cites that chat (about/source.ts).
    if (!note.source) { const about = aboutSource((input as { aboutChat?: unknown })?.aboutChat, ctx.actor); if (about) note.source = about; }
    await kv.set(ctx, note, input.expectedWorkspace);
    if (original) await copyImages(ctx, original.id, note.id, note.text, input.expectedWorkspace);
    ctx.log("created", note.id);
    await publishSidebar(ctx);
    return { id: note.id, note: view(note), undo: undoCreate(note) };
  },

  async "notes.list.v1"(input, ctx) {
    const limit = clampLimit(input?.limit, 200, 500);
    const by = ctx.settings?.sort === "title" ? "title" : "recent";
    const pinnedOnly = input?.pinned === true;
    const kind = optionalKind(input?.kind);
    const within = await folderScope(ctx, input?.folder);
    // The index orders by recency only, so a title sort ranks the library itself. It can narrow to a kind, so that
    // `limit` counts the notes of that kind and not the newest notes of any kind; where it cannot (an older host),
    // `indexedLive` says so and the library is ranked here, to the same answer.
    // The index does not know folders, so a list of one folder ranks the library itself too.
    const indexed = by === "recent" && !within ? await indexedLive(ctx, pinnedOnly ? "pinnedOnly" : "pinnedFirst", limit, true, kind) : undefined;
    return { notes: (indexed?.notes ?? (await listNotes(ctx, by, limit, pinnedOnly, kind, within))).map(view) };
  },

  async "notes.search.v1"(input, ctx) {
    if (typeof input?.query !== "string") throw new Error('"query" must be a string');
    return { notes: await search(ctx, input.query, clampLimit(input.limit, 50, 200), optionalKind(input.kind), await folderScope(ctx, input.folder)) };
  },

  async "notes.update.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const kind = optionalKind(input?.kind);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw new Error(`No note with id ${id}`);
    if (isTrashed(cur)) throw new Error(IN_TRASH);
    // A guarded write (Stain's swap in a note, its undo): leave the note alone if anyone changed it after it was read.
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== cur.updatedAt) throw new Error(CHANGED_SINCE);
    let next: Note = { ...cur };
    if (input.text !== undefined) next.text = requireText(input.text);
    if (input.pinned !== undefined) next.pinned = input.pinned === true;
    // Reclassifying: only when the kind asked for is not what the note already is, so a stored note is not rewritten for nothing.
    const rekind = kind !== undefined && kind !== kindOf(cur);
    if (rekind) next = withKind(next, kind);
    // Filing: `folder` moves the note into a folder that is there; null takes it out of its folder. Filing alone is not
    // an edit: the text, the pin and the time it was last edited stay as they were.
    if (input.folder !== undefined) {
      const to = input.folder === null || input.folder === "" ? undefined : requireFolder(await folderStore.get(ctx, input.expectedWorkspace), requireFolderId(input.folder, "folder")).id;
      if (to !== cur.folder) {
        next = withFolder(next, to);
        if (next.text === cur.text && next.pinned === cur.pinned && !rekind) {
          await kv.set(ctx, next, input.expectedWorkspace);
          ctx.log("filed", id);
          return { note: view(next) };
        }
      }
    }
    if (next.text !== cur.text || next.pinned !== cur.pinned || rekind) {
      // Baton (labs): who wrote the text last, so an open pane can hold an agent's edit; and an agent's text that anyone
      // else writes over is always kept in History, so an edit a pane held and never took is not lost.
      const agent = byAgent(ctx.actor);
      const kept = next.text !== cur.text ? await revs.keep(ctx, cur, next.text, input.expectedWorkspace, false, cur.editedBy === "agent" && !agent) : null;
      next.updatedAt = Date.now();
      next = stampWriter(cur, next, agent);
      await kv.set(ctx, next, input.expectedWorkspace);
      // A pin is a place: unpinning ends it, so the kept spot goes with it.
      if (cur.pinned && !next.pinned) await forgetSpot(ctx, id);
      await publishSidebar(ctx);
      // A change to the text alone can be taken back from the bar, when a kept version holds the text before it.
      const undo = kept && next.pinned === cur.pinned && !rekind ? undoText(kept, cur.text, next) : null;
      if (undo) return { note: view(next), undo };
    }
    return { note: view(next) };
  },

  async "notes.widget.pinned.v1"(input, ctx) {
    const limit = clampLimit(input?.limit, 5, 20);
    const { notes, total } = (await indexedLive(ctx, "pinnedOnly", limit, false)) ?? (await newestLive(ctx, limit, true));
    return pinnedWidget(notes, limit, undefined, total);
  },

  async "notes.widget.recent.v1"(input, ctx) {
    const limit = clampLimit(input?.limit, 5, 20);
    const { notes, total } = (await indexedLive(ctx, "updated", limit, false)) ?? (await newestLive(ctx, limit, false));
    return recentWidget(notes, limit, undefined, total);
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
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== cur.updatedAt) throw new Error(CHANGED_SINCE);
    const rev = (await revs.get(ctx, id, input.expectedWorkspace)).find((r) => r.id === revisionId);
    if (!rev) throw new Error("That revision is no longer kept. Notes keeps the last 10 versions of each note.");
    if (rev.text === cur.text) return { note: view(cur), restored: false };
    // the text being replaced becomes a revision too, so a restore can itself be undone
    const kept = await revs.keep(ctx, cur, rev.text, input.expectedWorkspace, true);
    const next: Note = stampWriter(cur, { ...cur, text: rev.text, updatedAt: Date.now() }, byAgent(ctx.actor));
    await kv.set(ctx, next, input.expectedWorkspace);
    ctx.log("restored revision", id, revisionId);
    await publishSidebar(ctx);
    const undo = kept ? undoText(kept, cur.text, next) : null;
    return undo ? { note: view(next), restored: true, undo } : { note: view(next), restored: true };
  },

  async "notes.delete.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) return { deleted: false };
    // An undo from the bar names the note as the change left it: one edited since is left alone.
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== cur.updatedAt) throw new Error(CHANGED_SINCE);
    if (input.expectedTrashedAt !== undefined) {
      const expected = input.expectedTrashedAt;
      if (input.permanent !== true || !Number.isSafeInteger(expected) || expected < 0) throw new Error("A reviewed deletion needs its original Trash timestamp.");
      if (cur.trashedAt !== expected) return { deleted: false };
      const key = KEY_PREFIX + id;
      const result = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
        expectedWorkspace: input.expectedWorkspace,
        checks: { [key]: { present: true, value: cur } },
        deleteKeys: [key, REV_PREFIX + id],
      }).catch(e => {
        if (unsupported(e)) throw new Error("Update Mini before permanently deleting a reviewed note.");
        throw e;
      });
      if (result?.swapped === true) { await forgetSpot(ctx, id); await forgetHeld(ctx, id); await forgetImages(ctx, id, input.expectedWorkspace); }
      return { deleted: result?.swapped === true };
    }
    if (input.permanent !== true) {
      // Deleting moves the note to Trash. A note already there is not deleted again: only `permanent` removes it for good.
      if (isTrashed(cur)) return { deleted: false };
      const trashedAt = Date.now();
      await kv.set(ctx, { ...cur, trashedAt }, input.expectedWorkspace);
      ctx.log("trashed", id);
      await publishSidebar(ctx);
      return { deleted: true, undo: undoTrash(cur, trashedAt) };
    }
    await ctx.cap("storage.kv", input.expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key: KEY_PREFIX + id, expectedWorkspace: input.expectedWorkspace });
    try { await ctx.cap("storage.kv", input.expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key: REV_PREFIX + id, expectedWorkspace: input.expectedWorkspace }); }
    catch (e) { ctx.log("revisions not removed", String((e as Error)?.message ?? e)); }
    await forgetSpot(ctx, id);
    await forgetHeld(ctx, id);
    await forgetImages(ctx, id, input.expectedWorkspace);
    ctx.log("deleted", id);
    if (!isTrashed(cur)) await publishSidebar(ctx);
    return { deleted: true };
  },

  async "notes.restore.v1"(input, ctx) {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw new Error(`No note with id ${id}. It may have been deleted permanently.`);
    if (!isTrashed(cur)) return { note: view(cur), restored: false };
    // Everything else comes back as it was: text, pin, history and the time it was last edited.
    const { trashedAt: _trashedAt, ...kept } = cur;
    // Its folder too, while that folder is still there; a note whose folder was deleted comes back in no folder.
    let next: Note = kept;
    if (kept.folder !== undefined) {
      let folders: Folder[] | null = null;
      try { folders = await folderStore.get(ctx, input.expectedWorkspace); } catch (e) { ctx.log("folders not read", String((e as Error)?.message ?? e)); }
      if (folders && folderOf(kept, folders) === undefined) next = withFolder(kept, undefined);
    }
    const expected = input.expectedTrashedAt;
    if (expected !== undefined) {
      const changed = () => new Error("This note changed in Trash after that action. Review it in Trash before restoring.");
      if (!Number.isSafeInteger(expected) || expected < 0 || cur.trashedAt !== expected) throw changed();
      const key = KEY_PREFIX + id;
      const result = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
        expectedWorkspace: input.expectedWorkspace ?? ctx.context.workspace,
        checks: { [key]: { present: true, value: cur } },
        entries: { [key]: next },
      }).catch(e => {
        if (unsupported(e)) throw new Error("Update Mini to use Undo here, or review the note in Trash and restore it manually.");
        throw e;
      });
      if (result?.swapped !== true) throw changed();
    } else {
      await kv.set(ctx, next, input.expectedWorkspace);
    }
    ctx.log("restored", id);
    await publishSidebar(ctx);
    return { note: view(next), restored: true, undo: undoRestore(next) };
  },

  async "notes.trash.list.v1"(input, ctx) {
    return { notes: (await listNotes(ctx, "trash", clampLimit(input?.limit, 200, 500), false, optionalKind(input?.kind))).map(view) };
  },

  // Folders (folders.ts). Reading them changes nothing.
  async "notes.folders.list.v1"(_input, ctx) {
    return { folders: folderTree(await folderStore.get(ctx)) };
  },

  async "notes.folders.create.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error(WS_CHANGED);
    const out = await folderStore.change(ctx, input?.expectedWorkspace, (folders) => addFolder(folders, { name: input?.name, parent: input?.parent }));
    ctx.log("folder created", out.folder.id);
    return { folder: folderView(out.folders, out.folder.id) };
  },

  // Rename and/or move. The folder's notes name it by id, so they go with it and none is rewritten.
  async "notes.folders.update.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error(WS_CHANGED);
    const id = requireFolderId(input?.id);
    const out = await folderStore.change(ctx, input.expectedWorkspace, (folders) => { const o = changeFolder(folders, id, { name: input.name, parent: input.parent }); return { ...o, write: o.changed }; });
    if (out.changed) ctx.log("folder changed", id);
    return { folder: folderView(out.folders, id) };
  },

  // Deleting a folder moves every note in it, and in the folders inside it, to Trash, then removes those folders. The
  // notes go first: if one cannot be moved the folder is kept, so nothing is left filed under a folder that is gone and
  // the delete can be tried again. The library goes past a window at a time; only the ids to move are held.
  async "notes.folders.delete.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error(WS_CHANGED);
    const id = requireFolderId(input?.id);
    const folders = await folderStore.get(ctx, input.expectedWorkspace);
    const out = dropFolder(folders, id);
    if (!out.removed.size) return { deleted: false, folders: 0, trashed: 0 };
    const inside: string[] = [];
    await eachWindow(manyReader(ctx), await opening(ctx), (rows) => {
      for (const { value } of rows) if (isNote(value) && !isTrashed(value) && inFolder(value, out.removed)) inside.push(value.id);
    });
    let trashed = 0;
    const trashedAt = Date.now();
    try {
      for (const noteId of inside) {
        const cur = await kv.get(ctx, noteId, input.expectedWorkspace);
        // Moved out, trashed or deleted since the read: no longer this folder's to trash.
        if (!cur || isTrashed(cur) || !inFolder(cur, out.removed)) continue;
        await kv.set(ctx, { ...cur, trashedAt }, input.expectedWorkspace);
        trashed++;
      }
    } catch (e) {
      ctx.log("folder not deleted", id, String((e as Error)?.message ?? e));
      if (trashed) await publishSidebar(ctx);
      throw new Error(`Not every note could be moved to Trash, so the folder was kept. ${trashed} of ${inside.length} moved. Try again.`);
    }
    // Taken out of the list as it is now: a folder another writer made or renamed while the notes moved is kept.
    await folderStore.change(ctx, input.expectedWorkspace, (now) => { const o = dropFolder(now, id); return { folders: o.folders, write: o.removed.size > 0 }; });
    ctx.log("folder deleted", id, "notes trashed", trashed);
    if (trashed) await publishSidebar(ctx);
    return { deleted: true, folders: out.removed.size, trashed };
  },

  // A note as a file (portable.ts). Reads the note and answers the file's name and text; whoever asked saves it. A note in
  // Trash can still be exported: it is the person's text until it is deleted for good.
  async "notes.export.v1"(input, ctx) {
    const id = requireId(input?.id);
    const format = exportFormat(input?.format);
    const note = await kv.get(ctx, id);
    if (!note) throw new Error(`No note with id ${id}`);
    // The note's own images go into the file (images.ts): each one its text names is read once, and one that cannot be
    // read is counted as not included, never a reason to fail the export.
    const images = new Map<string, StoredImage>();
    for (const imageId of imageRefs(typeof note.text === "string" ? note.text : "").slice(0, MAX_NOTE_IMAGES)) {
      try {
        const image = readImage((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: imageKey(id, imageId) }))?.value);
        if (image) images.set(imageId, image);
      } catch (e) { ctx.log("image not read", String((e as Error)?.message ?? e)); }
    }
    return exportNote(note, format, (imageId) => images.get(imageId));
  },

  // An image kept with a note (images.ts): one storage value per image, beside the note. The note's text is not touched
  // here; the caller writes the Markdown this answers into the note. Refused for a note in Trash, as an edit is.
  async "notes.images.add.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error(WS_CHANGED);
    const id = requireId(input?.id);
    const imageId = input.imageId === undefined ? newImageId() : requireImageId(input.imageId);
    const image = checkImage(input);
    const ws = input.expectedWorkspace;
    const note = await kv.get(ctx, id, ws);
    if (!note) throw new Error(`No note with id ${id}`);
    if (isTrashed(note)) throw new Error(IN_TRASH);
    const key = imageKey(id, imageId);
    const keys = await imageKeysOf(ctx, id, ws);
    if (keys.includes(key)) throw new Error("That image is already kept.");
    if (keys.length >= MAX_NOTE_IMAGES) {
      // Full: images that neither the note's text nor any of its kept versions names any more make room.
      const named = new Set(imageRefs(note.text));
      for (const rev of await revs.get(ctx, id, ws)) for (const ref of imageRefs(rev.text)) named.add(ref);
      const spare = keys.filter((k) => !named.has(k.slice(imagePrefix(id).length)));
      if (!spare.length) throw new Error(`This note already keeps ${MAX_NOTE_IMAGES} images. Take one out of the note first.`);
      for (const k of spare) await ctx.cap("storage.kv", ws === undefined ? "delete" : "deleteGuarded", { key: k, expectedWorkspace: ws });
    }
    await ctx.cap("storage.kv", ws === undefined ? "set" : "setGuarded", { key, value: image, expectedWorkspace: ws });
    ctx.log("image kept", id, imageId, image.bytes);
    return { imageId, markdown: imageMarkdown(imageId, image.name ?? "Image"), mime: image.mime, bytes: image.bytes };
  },

  async "notes.images.get.v1"(input, ctx) {
    const id = requireId(input?.id);
    const imageId = requireImageId(input?.imageId);
    const image = readImage((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: imageKey(id, imageId) }))?.value);
    if (!image) throw new Error("That image is no longer kept with this note.");
    return { imageId, mime: image.mime, data: image.data, bytes: image.bytes, ...(image.name ? { name: image.name } : {}) };
  },

  // `.md` files as new plain notes (portable.ts). Every file ends as a note or in `skipped` with a reason; no note is
  // ever written over. A file whose text is already a note here is skipped and named, unless `duplicates` is "keep".
  async "notes.import.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
    const files: unknown = input?.files;
    if (!Array.isArray(files) || !files.length) throw new Error('"files" must be a list of files, each with its name and its text');
    if (files.length > IMPORT_MAX_FILES) throw new Error(`"files" holds more than ${IMPORT_MAX_FILES} files. Import them ${IMPORT_MAX_FILES} at a time.`);
    if (input.duplicates !== undefined && input.duplicates !== "skip" && input.duplicates !== "keep") throw new Error('"duplicates" must be skip or keep');
    const keep = input.duplicates === "keep";
    const report: ImportReport = { imported: [], skipped: [] };
    const read = files.map((file) => readMarkdownFile(file));

    // Which of these texts a live note already holds: the library goes past a window at a time, and only the matches stay.
    const here = new Map<string, { id: string; title: string }>();
    if (!keep) {
      const wanted = new Set(read.flatMap((r) => (r.ok ? [sameTextKey(r.text)] : [])));
      if (wanted.size) {
        await eachWindow(manyReader(ctx), await opening(ctx), (rows) => {
          for (const { value } of rows) {
            if (!isNote(value) || isTrashed(value) || typeof value.text !== "string") continue;
            const key = sameTextKey(value.text);
            if (wanted.has(key) && !here.has(key)) here.set(key, { id: value.id, title: titleOf(value.text) });
          }
        });
      }
    }

    const now = Date.now();
    const inThisImport = new Map<string, { id: string; title: string; file: string }>();
    for (const [at, r] of read.entries()) {
      if (!r.ok) { const { ok: _ok, ...skipped } = r; report.skipped.push(skipped); continue; }
      const key = sameTextKey(r.text);
      if (!keep) {
        const existing = here.get(key);
        const twin = inThisImport.get(key);
        const dup: SkippedFile | undefined = existing ? { file: r.file, code: "duplicate", reason: `Already in Notes as “${existing.title}”`, existing }
          : twin ? { file: r.file, code: "duplicate", reason: `Same text as ${twin.file} in this import`, existing: { id: twin.id, title: twin.title } } : undefined;
        if (dup) { report.skipped.push(dup); continue; }
      }
      // Each file its own moment in the id, so two notes of one import can never share an id and write over each other.
      const note: Note = { id: newId(now + at), text: r.text, pinned: false, createdAt: now, updatedAt: now };
      try {
        await kv.set(ctx, note, input.expectedWorkspace);
      } catch (e) {
        // The storage error is for the log, not the report: it may name paths.
        ctx.log("import not saved", String((e as Error)?.message ?? e));
        report.skipped.push({ file: r.file, code: "not_saved", reason: SKIP_REASON.not_saved });
        continue;
      }
      inThisImport.set(key, { id: note.id, title: r.title, file: r.file });
      report.imported.push({ file: r.file, id: note.id, title: r.title });
    }
    ctx.log("imported", report.imported.length, "skipped", report.skipped.length);
    if (report.imported.length) await publishSidebar(ctx);
    return report;
  },

  // "Kept about this" (about/match.ts): what is kept about a web page, an Agent chat or a document. A document is
  // looked up through the index (a note cites it by writing its path); a page or a chat reads the whole library a
  // window at a time, as a search does without the index: the index knows a note's words and kind, not the address
  // it was kept from or the chat that made it. Only the rows it answers with are held.
  async "notes.about.v1"(input, ctx) {
    return aboutLookup(input, async (each, subject) => {
      const read = manyReader(ctx);
      // The index's candidates when every note that could belong has the subject's words in its text (a document's
      // path); otherwise, or when the host has no index for them, the library a window at a time.
      const terms = aboutTerms(subject);
      const keys = terms ? await indexedSearchKeys(ctx, "notes", terms) : undefined;
      if (keys === undefined) { await eachWindow(read, await opening(ctx), (rows) => each(rows.map((row) => row.value))); return; }
      const mine = keys.filter((key) => key.startsWith(KEY_PREFIX));
      for (let i = 0; i < mine.length; i += SEARCH_WINDOW) {
        const window = mine.slice(i, i + SEARCH_WINDOW);
        const got = await read(window);
        each(window.map((key) => got.get(key)));
      }
    });
  },
});
