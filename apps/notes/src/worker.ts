// Headless implementation of the Notes actions. Runs in the host's QuickJS runtime, so the agent, the CLI,
// external agents and this app's own UI all go through the same code. Storage is `storage.kv`, one key per note.
import { defineWorker, indexedDocumentList, indexedSearchKeys } from "@mini/sdk/worker";
import type { DocumentFacet, DocumentOrder, WorkerActions, WorkerCtx } from "@mini/sdk/worker";
import { offerData, type OffersData } from "@mini/sdk/offerData";
import { liveRoomHere } from "@mini/sdk/teamCopy";
import { NOTES_ROOM, validNote } from "./collab";
import { searchTerms, unquoted } from "./accents";
import { type MoveActions, moveActions } from "./move/steps";
import { APP_ID, KEY_PREFIX, LISTED, LISTED_MOST, byAgent, onlyAdds, stampWriter, type NoteSource, type UndoHint, type NotesActions, type Note, type NoteKind, NOTE_KINDS, kindOf, optionalKind, withKind, safeUrl, REV_PREFIX, type Revision, type SearchHit, captureText, clampLimit, isTrashed, liveNotes, noteOrder, trashOrder, trashedNotes, pinnedWidget, recentWidget, recentEntries, RECENT_WINDOW, newId, recordRevision, requireId, requireRevisionId, requireText, revisionView, searchNotes, searchRanker, sidebarEntries, sortNotes, titleOf, view, words, AGENTS_ONLY_READ, CHANGED_SINCE, changedSince, agentsOnlyRead, fromPerson, withAgentAccess, type AgentAccess, undoCreate, undoLook, undoRestore, undoText, undoTrash } from "./core";
import { withWholeText } from "@mini/sdk/wholeText";
import { morePlaceStates, placesKey, placeStateOf, spotKey } from "./place";
import { heldKey } from "./baton";
import { backKey } from "./bringback/model";
import { goKey } from "./gothrough/model";
import { sentKey, wayKey } from "./board/send";
import { decisionOrigin } from "./board/origin";
import { ALL_NOTES_ROW, onlyOpenIds, withOpenRows } from "./openRow";
import { LAUNCHER_NOTES, searchScreen } from "./launcherScreen";
import { KIN_SOURCE_FIELD, kinCitedPage, kinSourceOf, type SidebarEntry } from "@mini/types";
import { wayOfCreate } from "./capture/keptWay";
import { relayedSource } from "./capture/relay";
import { aboutLookup, aboutTerms } from "./about/match";
import { readsEchoes } from "./about/echoes";
import { linkedItems, mineId, mineKey, parseLinkedAsk, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import { isTeamWorkspace } from "@mini/types/workspace";
import { isPageLinksActor } from "@mini/sdk/page-links";
import { notePageLinks, teamCopyOf, teamNote } from "./about/pageLinks";
import { moverOnly } from "@mini/types/moveWork";
import { noteMentions } from "./teamrecords/mentions";
import { aboutSource } from "./about/source";
import { addToMeeting, findMeeting, startMeeting, undoAdd, type MeetingStore } from "./meeting/serve";
import { dayStore, type DayStoreParts } from "./today/store";
import { addToDay, journalWidget, listDays, widgetDays } from "./today/serve";
import { dayBook, dayNotes } from "./today/model";
import { dateOf, datedTodos, dayOf, todosIn, type DatedTodo, type Todo } from "./todos/model";
import { rewordIn, undoReword, wordsWithDay } from "./todos/move";
import { unread } from "./unread";
import { TODO_NOTE_KEY, WIDGET_LINES_TEXT, WIDGET_NOTES, WIDGET_TEXT, newTodoNote, noteChoices, tickIn, todoWords, todosWidget, undoTick, undoTodo, withTodo, withoutTodo } from "./todos/widget";
import { lineLike, oneNoteChoices, oneNoteWidget } from "./onenote/widget";
import { mayHoldTicked, tickedSince, type TickedTodo } from "./todos/ticked";
import { aboutAnswer, aboutAsk, mayAskAbout, meetingDays, todosAbout, type AboutFound } from "./todos/about";
import { meetingOf } from "./meeting/model";
import { MEETING_KEY } from "./meeting/record";
import { teamMeetingId } from "./meeting/team";
import { openAnswer, openAsk, openTodos, type OpenTodo } from "./todos/list";
import { appendAsk, appendPut, foldName, foldedTitle, newRunningNote, notYetIn } from "./append";
import { NOTE_GONE, ONLY_READ, addedLines, linesHint, takeOut, undoAppend } from "./appendUndo";
import { lookBack, lookOf, lookPatch, patched, sameLook, stillLooks, withLook, type LookPatch } from "./look/model";
import { markOf } from "./mark";
import { copiedText, copyAsk } from "./copyNote";
import { noteCalled, showParams, wayOf } from "./show/model";
import { type UnchangedNote, unchangedAnswer, unchangedAsk, unchangedIn } from "./unchanged";
import { backupAsk, backupPage } from "./backup";
import { addBeside, findBeside, undoBeside, type BesideStore } from "./beside/serve";
import { exportAll, importAdd, importCheck, importUndo, recordOf, type BringStore } from "./bring/serve";
import { addWorks, checkWorks } from "./highlights/serve";
import { IMPORT_MAX_FILES, SKIP_REASON, exportFormat, exportNote, readMarkdownFile, sameTextKey, type ImportReport, type SkippedFile } from "./portable";

/** Open to-dos of a team's shared meeting notes that go to Schedule at once, and how much of each. */
const TEAM_TODOS_MOST = 20, TEAM_TODO_CHARS = 400;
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
async function firstPage(ctx: WorkerCtx, limit: number, prefix = KEY_PREFIX): Promise<{ rows: Row[]; whole: boolean }> {
  try {
    const r = await ctx.cap<{ entries?: Row[] }>("storage.kv", "getPrefix", { prefix, limit });
    if (r && Array.isArray(r.entries)) return { rows: r.entries, whole: r.entries.length < limit };
  } catch (e) { if (!unsupported(e)) throw e; }
  return { rows: [], whole: false };
}

/** Every note key, sorted, as `list` names them. */
async function listKeys(ctx: WorkerCtx, prefix = KEY_PREFIX): Promise<string[]> {
  const r = await ctx.cap<{ keys?: unknown }>("storage.kv", "list", { prefix });
  if (!Array.isArray(r?.keys)) throw new Error("Notes could not be read: storage did not list its keys.");
  return r.keys.filter((k): k is string => typeof k === "string");
}

/** One whose words cannot be read (cut short, or written by a newer Notes) is left out of every list, so it never hides the rest. */
const isNote = (n: unknown): n is Note => typeof (n as Note | null | undefined)?.text === "string";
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
 * `limit` and has sent everything already. A host without `getPrefix` starts from the keys alone. `prefix`: the kept
 * copy of a team's notes, which is read the same way (about/pageLinks.ts).
 */
async function opening(ctx: WorkerCtx, prefix = KEY_PREFIX): Promise<Opening> {
  const first = await firstPage(ctx, SEARCH_WINDOW, prefix);
  const have = new Map(first.rows.map(({ key, value }) => [key, value]));
  const keys = first.whole ? [...have.keys()] : await listKeys(ctx, prefix);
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

// region storage
const kv = {
  get: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<Note | null> => {
    const r = await ctx.cap<{ value?: Note | null }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: KEY_PREFIX + id, expectedWorkspace });
    const note = r?.value ?? null;
    if (note !== null && !isNote(note)) throw unread("That note");
    return note;
  },
  set: (ctx: WorkerCtx, n: Note, expectedWorkspace?: string) => ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: KEY_PREFIX + n.id, value: n, expectedWorkspace }),
};
// endregion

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
    if (!isNote(n) || n.id !== row.key.slice(KEY_PREFIX.length) || isTrashed(n)
        || n.pinned !== row.pinned || n.updatedAt !== row.updatedAt || !ofKind(n, kind)) return undefined;
    notes.push(n);
  }
  return { notes, total: page.total };
}

/** How long a chat's own note stands in for the same one asked for again. A job that writes the same words every day still gets its note. */
const SAME_NOTE_MS = 12 * 60 * 60 * 1000;
/** The note this chat made a while ago with exactly these words, still as it was made. Looked for among the notes changed last; when they cannot be read, a second note is the lesser harm. */
async function madeAlready(ctx: WorkerCtx, text: string, kind: NoteKind, by: NoteSource, now: number): Promise<Note | undefined> {
  try {
    const { notes } = (await indexedLive(ctx, "updated", 30, false)) ?? (await newestLive(ctx, 30, false));
    return notes.find((n) => n.text === text && kindOf(n) === kind && n.madeBy?.id === by.id && n.madeBy.appId === by.appId && now - n.createdAt < SAME_NOTE_MS);
  } catch (e) { ctx.log("same note not looked for", String((e as Error)?.message ?? e)); return undefined; }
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
async function listNotes(ctx: WorkerCtx, listing: Listing, limit: number, pinnedOnly = false, kind?: NoteKind): Promise<Note[]> {
  const read = manyReader(ctx);
  // `kind` is part of what is shown, so `limit` counts only notes of that kind, on every path below.
  const shown = (v: unknown): v is Note => isNote(v) && isTrashed(v) === (listing === "trash") && (!pinnedOnly || v.pinned) && ofKind(v, kind);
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
    if (attempt === SEARCH_ATTEMPTS) throw Object.assign(new Error("Notes changed while they were being listed. List them again."), { code: "conflict" });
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
async function search(ctx: WorkerCtx, query: string, limit: number, kind?: NoteKind): Promise<SearchHit[]> {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const read = manyReader(ctx);
  const among = (values: unknown[]) => searchNotes(liveNotes(values.filter(isNote)).filter((n) => ofKind(n, kind)), query, limit);
  // The index holds the text as it is written, a word at a time: it is asked with the words as they were typed.
  let keys = await indexedSearchKeys(ctx, "notes", words(unquoted(query)), undefined, facetOf(kind));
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
        if (isNote(n) && !isTrashed(n) && ofKind(n, kind)) ranker.offer(k, n);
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
        if (!hit || !ofKind(hit, kind)) { changed = true; break; }
        hits.push(hit);
      }
    }
    if (!changed) return hits;
    if (attempt === SEARCH_ATTEMPTS) throw Object.assign(new Error("Notes changed while they were being searched. Search again."), { code: "conflict" });
    keys = await listKeys(ctx);
  }
}

/** Each note's earlier versions: one key per note, a bounded list, guarded like the note itself. */
const revs = {
  stored: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<unknown> =>
    (await ctx.cap<{ value?: unknown }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: REV_PREFIX + id, expectedWorkspace }))?.value ?? null,
  /** Those that can be read. `keep` writes on what is stored, so one that cannot be read stays among them. */
  get: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<Revision[]> => {
    const list = await revs.stored(ctx, id, expectedWorkspace);
    return Array.isArray(list) ? list.filter((r): r is Revision => typeof r?.id === "string" && typeof r.text === "string") : [];
  },
  set: (ctx: WorkerCtx, id: string, list: Revision[], expectedWorkspace?: string) => ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: REV_PREFIX + id, value: list, expectedWorkspace }),
  /**
   * Set the old text aside before it is overwritten. Ordinary edits can save if history fails. A restore must be
   * reversible. `always` keeps it however recently the last one was kept, without failing the edit (Baton: an agent's text).
   * Answers the versions as they stand afterwards (for the change's undo), or null when they could not be read or kept.
   */
  async keep(ctx: WorkerCtx, prev: Note, nextText: string, expectedWorkspace?: string, force = false, always = false): Promise<Revision[] | null> {
    try {
      const list = await revs.stored(ctx, prev.id, expectedWorkspace) ?? [];
      if (!Array.isArray(list)) throw unread("The earlier versions of this note");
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

const IN_TRASH = "That note is in Trash. Restore it to change it.";
/** With a code of their own, so a routine that uses the note can tell these from any other failure and offer another note. */
const noNote = (id: string) => Object.assign(new Error(`No note with id ${id}`), { code: "not_found" });
const inTrash = (message: string) => Object.assign(new Error(message), { code: "conflict", detail: { reason: "in_trash" } });

/** Before any change to a stored note: one the person marked read-only for agents is changed by the person alone (D91). */
function mayChange(note: Note, ctx: WorkerCtx): void {
  if (agentsOnlyRead(note) && !fromPerson(ctx.actor)) throw Object.assign(new Error(AGENTS_ONLY_READ), { code: "forbidden" });
}

/** The `agentAccess` an update asks for, or undefined for none. Only the person may ask; anyone else is told so, not ignored. */
function askedAccess(raw: unknown, ctx: WorkerCtx): AgentAccess | undefined {
  if (raw === undefined) return undefined;
  if (!fromPerson(ctx.actor)) throw Object.assign(new Error("Only the person can say what agents may do with a note."), { code: "forbidden" });
  if (raw !== "read" && raw !== "change") throw Object.assign(new Error('"agentAccess" must be read or change'), { code: "invalid_input" });
  return raw;
}

/** Keeps another look on what is stored now, so that words saved from another window at this moment are never written over. */
async function relooked(ctx: WorkerCtx, from: Note, look: LookPatch, expectedWorkspace: string | undefined): Promise<Note> {
  for (let cur: Note | null = from, attempt = 1; cur && !isTrashed(cur); cur = await kv.get(ctx, from.id, expectedWorkspace), attempt++) {
    const next = withLook(cur, patched(lookOf(cur), look));
    if (await swapNote(ctx, cur, next, expectedWorkspace)) return next;
    if (attempt === 4) break;
  }
  throw changedSince();
}

/** What takes back another icon or cover (`lookBack`), while the note still has the one the change gave it. */
function undoCover(before: Note, after: Note): UndoHint {
  return { action: "notes.update.v1", input: { id: after.id, ...lookBack(lookOf(before), lookOf(after)) }, title: `Put the look of “${titleOf(after.text)}” back` };
}

/** Entries `sidebarEntries` keeps. */
const SIDEBAR_LIMIT = 50;

/** Drop a note's kept spot and its more places (place.ts). Never fails the action: a stale spot is only ever read to say "moved". */
async function forgetSpot(ctx: WorkerCtx, id: string) {
  try { await ctx.cap("storage.kv", "delete", { key: spotKey(id) }); } catch (e) { ctx.log("spot not removed", String((e as Error)?.message ?? e)); }
  try { await ctx.cap("storage.kv", "delete", { key: placesKey(id) }); } catch (e) { ctx.log("places not removed", String((e as Error)?.message ?? e)); }
}

/** A note deleted for good takes with it the Agent's edits its pane was holding (Baton, labs) and what it sent to Board, where it came from, the day it was to come back on and the times its list was gone through. */
async function forgetHeld(ctx: WorkerCtx, id: string) {
  for (const key of [sentKey(id), wayKey(id)]) {
    try { await ctx.cap("storage.kv", "delete", { key }); } catch (e) { ctx.log("board record or way back not removed", String((e as Error)?.message ?? e)); }
  }
  try { await ctx.cap("storage.kv", "delete", { key: heldKey(id) }); } catch (e) { ctx.log("held edits not removed", String((e as Error)?.message ?? e)); }
  try { await ctx.cap("storage.kv", "delete", { key: backKey(id) }); } catch (e) { ctx.log("day to come back not removed", String((e as Error)?.message ?? e)); }
  try { await ctx.cap("storage.kv", "delete", { key: goKey(id) }); } catch (e) { ctx.log("times through the list not removed", String((e as Error)?.message ?? e)); }
}

/**
 * Keep Mini's sidebar showing the pinned notes, then a handful of recently edited ones (titles only, flow TAB-30), the notes that
 * are only open, and "All notes" when there are more. A view marks the row of the note it shows (openRow.ts), and `set` replaces
 * every row, so the marks are read first and put back; `set` and not `upsert`, which would list a new note last. Called
 * after every change to a note, so the rows follow the list. Never fails the action: the sidebar is a view, not the data.
 */
// region sidebar
async function publishSidebar(ctx: WorkerCtx) {
  try {
    const pinned = (await indexedLive(ctx, "pinnedOnly", SIDEBAR_LIMIT, false)) ?? (await newestLive(ctx, SIDEBAR_LIMIT, true));
    const shown = pinned.notes.filter((n) => n.pinned);
    // Pins as places: each pinned note's kept spot (place.ts), read only to say whether it is still in the note.
    let spots = new Map<string, unknown>();
    try { spots = await readMany(ctx, shown.flatMap((n) => [spotKey(n.id), placesKey(n.id)])); } catch (e) { ctx.log("spots not read", String((e as Error)?.message ?? e)); }
    // The recent rows are a glance: if they cannot be read, the pinned rows still go out.
    let recent: Note[] = [];
    let total = 0;
    try { ({ notes: recent, total } = (await indexedLive(ctx, "updated", RECENT_WINDOW, false)) ?? (await newestLive(ctx, RECENT_WINDOW, false))); } catch (e) { ctx.log("recent notes not read", String((e as Error)?.message ?? e)); }
    const listed: SidebarEntry[] = [
      ...sidebarEntries(pinned.notes, (n) => placeStateOf(n.text, spots.get(spotKey(n.id))), (n) => morePlaceStates(titleOf(n.text), n.text, spots.get(placesKey(n.id)))),
      ...recentEntries(recent),
    ];
    // Last, so that little can change between reading the marks and putting them back.
    let marked: SidebarEntry[] = [];
    let open = new Map<string, unknown>();
    try {
      marked = (await ctx.cap<{ entries?: SidebarEntry[] }>("shell.sidebar", "list", {}))?.entries ?? [];
      const ids = onlyOpenIds(listed, marked);
      if (ids.length) open = await readMany(ctx, ids.map((id) => `${KEY_PREFIX}${id}`));
    } catch (e) { ctx.log("open notes not read", String((e as Error)?.message ?? e)); }
    const rows = withOpenRows(listed, marked, (id) => { const n = open.get(`${KEY_PREFIX}${id}`); return isNote(n) && !isTrashed(n) ? n : undefined; });
    await ctx.cap("shell.sidebar", "set", { entries: total > rows.length ? [...rows, ALL_NOTES_ROW] : rows });
  } catch (e) { ctx.log("sidebar not updated", String((e as Error)?.message ?? e)); }
}
// endregion

/** What a meeting's notes read and write through (meeting/serve.ts): the same notes, versions and rows as every action here. */
const meetingStore = (ctx: WorkerCtx): MeetingStore => ({
  read: async (ids) => new Map([...await readMany(ctx, ids.map((id) => KEY_PREFIX + id))].flatMap(([key, n]) => (isNote(n) ? [[key.slice(KEY_PREFIX.length), n]] : []))),
  keep: async (note, nextText) => { await revs.keep(ctx, note, nextText, ctx.context.workspace, true); },
  publish: () => publishSidebar(ctx),
});

/** How "Take notes beside this" reads and changes a note (beside/serve.ts): through the update action, only while it is as it was read. */
const besideStore = (ctx: WorkerCtx): BesideStore => ({
  read: async (id) => (await kv.get(ctx, id, ctx.context.workspace)) ?? null,
  write: async (note, text) => {
    try { await worker["notes.update.v1"]({ id: note.id, text, expectedUpdatedAt: note.updatedAt, expectedWorkspace: ctx.context.workspace }, ctx); return true; }
    catch (e) { if ((e as Error)?.message === CHANGED_SINCE) return false; throw e; }
  },
});

/** What bringing notes in and taking all of them out reads and writes through (bring/serve.ts). */
const bringStore = (ctx: WorkerCtx): BringStore => ({
  each: async (look) => eachWindow(manyReader(ctx), await opening(ctx), (rows) => look(rows.map((row) => row.value).filter(isNote))),
  after: async (id, take, pass) => {
    const read = manyReader(ctx), keys = (await listKeys(ctx)).filter((key) => key > KEY_PREFIX + (id ?? "")).sort();
    for (let i = 0; i < keys.length; i += SEARCH_WINDOW) {
      const window = keys.slice(i, i + SEARCH_WINDOW), got = await read(window);
      for (const key of window) {
        const n = got.get(key);
        // Gone since the keys were listed: nothing is there.
        if (n === undefined || n === null) continue;
        if (!isNote(n)) pass(n);
        else if (!isTrashed(n) && !take(n)) return;
      }
    }
  },
  read: (keys) => readMany(ctx, keys),
  publish: () => publishSidebar(ctx),
});

/** The most dated to-dos one answer holds. */
const DATED_MOST = 500;
/** The most ticked to-dos one answer holds. */
const TICKED_MOST = 100;
/** The notes looked into for them, the latest changed first. */
const TICKED_NOTES = 60;
/** Times an append reads a note that keeps changing before it gives up. Of several at once one gets through each time, so this is how many may come together. */
const APPEND_ATTEMPTS = 25;
/** `note.new:<mark of its title>`: the id given to a note that is being made. */
const NEW_KEY = "note.new:", TODO_NEW_KEY = "todos.note.new";
/** Two asks for the same new note this close together mean one note. */
const TOGETHER_MS = 60_000;

/**
 * The id for a note that several may be making at this moment, each with something of its own to put in it: the pages that changed at
 * once, say, each with its line for "Page changes". The first to ask leaves the id for the others (`key`), and `swapNote` then lets one of
 * them make the note, while the rest add to it. A host without `compareExchangeMany` gives an id of its own, as before.
 */
async function idTogether(ctx: WorkerCtx, key: string): Promise<string> {
  const now = Date.now(), mine = { id: newId(now), at: now };
  for (let attempt = 0; attempt < APPEND_ATTEMPTS; attempt++) {
    const kept = (await ctx.cap<{ value?: { id?: unknown; at?: unknown } | null }>("storage.kv", "get", { key }))?.value ?? null;
    if (typeof kept?.id === "string" && typeof kept.at === "number" && Math.abs(now - kept.at) < TOGETHER_MS) return kept.id;
    try {
      const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks: { [key]: kept === null ? { present: false } : { present: true, value: kept } }, entries: { [key]: mine } });
      if (r?.swapped === true) return mine.id;
    } catch (e) { if (!unsupported(e)) throw e; return mine.id; }
  }
  return mine.id;
}
/** Keeps a note only if what is stored is still `was` (null: nothing yet), in one step, so that two at once never write over each other. */
async function swapNote(ctx: WorkerCtx, was: Note | null, n: Note, expectedWorkspace: string | undefined): Promise<boolean> {
  try {
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks: { [KEY_PREFIX + n.id]: was ? { present: true, value: was } : { present: false } }, entries: { [KEY_PREFIX + n.id]: n }, ...(expectedWorkspace === undefined ? {} : { expectedWorkspace }) });
    return r?.swapped === true;
  } catch (e) { if (!unsupported(e)) throw e; await kv.set(ctx, n, expectedWorkspace); return true; }
}
type CreatedNote = NotesActions["notes.create.v1"]["output"];
// region create
/** Makes a note. `id`: one agreed on with others that may be making it too (`idTogether`); null when one of them already has. */
async function createNote(input: NotesActions["notes.create.v1"]["input"], ctx: WorkerCtx, id?: string): Promise<CreatedNote | null> {
  if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
  // A capture (an intent with a source) keeps where it came from as a citation footer.
  const text = requireText(captureText(requireText(input?.text), { url: input.url, title: input.sourceTitle, app: input.app }));
  const asked = optionalKind(input?.kind), asLook = lookPatch(input?.look);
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
  // The same note asked for again in the same chat: one is enough, and it stays as it is.
  const there = id === undefined && madeBy && !forkedFrom ? await madeAlready(ctx, text, kind, madeBy, now) : undefined;
  if (there) return { id: there.id, note: view(there), already: true, undo: null };
  const note = withKind<Note>({ id: id ?? newId(now), text, pinned: input.pinned === true, createdAt: now, updatedAt: now, ...(source ? { source } : {}), ...(madeBy ? { madeBy } : {}), ...(forkedFrom ? { forkedFrom } : {}) }, kind);
  // A copy looks like the note it is a copy of.
  const look = asLook ? patched({}, asLook) : lookOf(original);
  if (look.icon || look.cover) note.look = look;
  // "Kept about this": a note jotted in Notes' own panel about a chat cites that chat (about/source.ts).
  if (!note.source) { const about = aboutSource((input as { aboutChat?: unknown })?.aboutChat, ctx.actor); if (about) note.source = about; }
  if (id === undefined) await kv.set(ctx, note, input.expectedWorkspace);
  else if (!await swapNote(ctx, null, note, input.expectedWorkspace)) return null;
  ctx.log("created", note.id);
  // The way back to what an app made it of. Never a reason for the note not to be there.
  const way = wayOfCreate(input, ctx.actor, titleOf(text));
  if (way) try { await ctx.cap("storage.kv", "set", { key: wayKey(note.id), value: way }); } catch (e) { ctx.log("way back not kept", String((e as Error)?.message ?? e)); }
  await publishSidebar(ctx);
  // With a sum of its words: a line added since and taken out again leaves it the note that was made, and it can still go.
  const undo = undoCreate(note);
  // In a team's place Notes shows the team's notes, and this one is not among them: whoever reads the answer is told where it went.
  return { id: note.id, note: view(note), undo: { ...undo, input: { ...undo.input, expectedMark: markOf(note.text) } }, ...(isTeamWorkspace(ctx.context) ? { message: OWN_NOTE } : {}) };
}
// endregion

/** What the days' notes need from here (today/store.ts): Notes' own actions, with their rules and their Undo. */
const days = (ctx: WorkerCtx, expectedWorkspace?: string) => dayStore(ctx, expectedWorkspace, {
  read: manyReader(ctx), all: () => listNotes(ctx, "recent", LISTED_MOST), together: (key) => idTogether(ctx, key), create: (text, id) => createNote({ text, expectedWorkspace }, ctx, id),
  append: (id, text) => worker["notes.append.v1"]({ id, text, ...(expectedWorkspace === undefined ? {} : { expectedWorkspace }) }, ctx),
} satisfies DayStoreParts);

/** The open to-dos of the notes edited last, newest note first, and whether there was more than a widget may read. */
async function recentTodos(ctx: WorkerCtx, today: string): Promise<{ todos: Todo[]; more: boolean }> {
  const page = await indexedDocumentList(ctx, "updated", WIDGET_NOTES);
  // Without the index: a note's id begins with the time it was made, so the last keys are the newest notes.
  const all = page ? page.rows.map((r) => r.key) : (await listKeys(ctx)).reverse();
  const keys = all.slice(0, WIDGET_NOTES);
  const read = manyReader(ctx);
  const todos: Todo[] = [];
  let text = WIDGET_TEXT, boxed = WIDGET_LINES_TEXT, seen = 0;
  for (let i = 0; i < keys.length && text > 0 && boxed > 0; i += MANY_BATCH) {
    const window = keys.slice(i, i + MANY_BATCH);
    const got = await read(window);
    for (const k of window) {
      if (text <= 0 || boxed <= 0) break;
      seen++;
      const n = got.get(k) as Note | undefined;
      if (!isNote(n) || isTrashed(n) || typeof n.text !== "string") continue;
      text -= n.text.length;
      if (!n.text.includes("[ ]")) continue;
      boxed -= n.text.length;
      todos.push(...todosIn([n], today));
    }
  }
  return { todos, more: seen < keys.length || (page?.total ?? all.length) > keys.length };
}

/** The note a widget was chosen to show, while it is there and not in Trash. */
async function chosenNote(ctx: WorkerCtx, id: unknown): Promise<Note | null> {
  if (typeof id !== "string" || !id || id.length > 200) return null;
  const n = await kv.get(ctx, id);
  return n && !isTrashed(n) && typeof n.text === "string" ? n : null;
}

/** The notes that what was typed in "Choose what it shows…" finds, as a search does, best first. */
const FOUND_NOTES = 50;
async function foundNotes(ctx: WorkerCtx, typed: string): Promise<Note[]> {
  const ids = (await search(ctx, typed.slice(0, 200), FOUND_NOTES)).map((h) => h.id), got = await manyReader(ctx)(ids.map((id) => KEY_PREFIX + id));
  return ids.map((id) => got.get(KEY_PREFIX + id)).filter((n): n is Note => isNote(n) && !isTrashed(n) && typeof n.text === "string");
}

/** The live notes among one window's rows. */
const liveIn = (rows: Row[]): Note[] => rows.map((row) => row.value).filter((n): n is Note => isNote(n) && !isTrashed(n) && typeof n.text === "string");

/** The plain note, changed last, whose whole first line is `title` (case and blank space aside). Trash and other kinds are not looked in. */
async function noteTitled(ctx: WorkerCtx, title: string): Promise<Note | undefined> {
  const want = foldName(title);
  let found: Note | undefined;
  const look = (rows: Row[]) => {
    for (const n of liveIn(rows)) if (ofKind(n, "note") && foldedTitle(n.text) === want && (!found || n.updatedAt > found.updatedAt)) found = n;
  };
  const read = manyReader(ctx);
  const keys = await indexedSearchKeys(ctx, "notes", words(title), undefined, facetOf("note"));
  if (keys === undefined) await eachWindow(read, await opening(ctx), look);
  else await eachWindow(read, { keys: keys.filter((key) => key.startsWith(KEY_PREFIX)), have: new Map(), whole: false }, look);
  return found;
}

/** Thrown by a change that named no version, when the note was written between the reading and the writing: `again` makes it on what is there now. */
const BUSY = Symbol("busy");
/** Runs a change that reads a note and writes it back, again whenever somebody else wrote the note in between, so that neither is lost. */
async function again<T>(change: (attempt: number) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await change(attempt); } catch (e) { if (e !== BUSY) throw e; if (attempt === APPEND_ATTEMPTS) throw changedSince(); }
  }
}

/** Runs a change to one line that is found by its words, again when the note was written since it was read: the person may be typing in it at this moment. */
async function onItsLine<T>(change: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await change(); } catch (e) { if ((e as Error)?.message !== CHANGED_SINCE || attempt === APPEND_ATTEMPTS) throw e; }
  }
}

async function updateNote(input: NotesActions["notes.update.v1"]["input"], ctx: WorkerCtx): Promise<NotesActions["notes.update.v1"]["output"]> {
  if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
  const id = requireId(input?.id);
  const kind = optionalKind(input?.kind);
  const access = askedAccess(input?.agentAccess, ctx), look = lookPatch(input?.look);
  const cur = await kv.get(ctx, id, input.expectedWorkspace);
  if (!cur) throw noNote(id);
  mayChange(cur, ctx);
  if (isTrashed(cur)) throw inTrash(IN_TRASH);
  // A guarded write (Stain's swap in a note, its undo): leave the note alone if anyone changed it after it was read.
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== cur.updatedAt) throw changedSince();
  const asWas = lookPatch(input.expectedLook);
  if (asWas && !stillLooks(lookOf(cur), asWas)) throw changedSince();
  let next: Note = { ...cur };
  if (input.text !== undefined) next.text = requireText(input.text);
  if (input.pinned !== undefined) next.pinned = input.pinned === true;
  // Reclassifying: only when the kind asked for is not what the note already is, so a stored note is not rewritten for nothing.
  const rekind = kind !== undefined && kind !== kindOf(cur);
  if (rekind) next = withKind(next, kind);
  // Marking is not an edit: a call that does nothing else keeps the time the note was last changed, and its place in the list.
  const remark = access !== undefined && (access === "read") !== agentsOnlyRead(cur);
  if (remark) next = withAgentAccess(next, access);
  // So is another icon or cover.
  const relook = look !== undefined && !sameLook(lookOf(cur), patched(lookOf(cur), look));
  if (relook) next = withLook(next, patched(lookOf(cur), look));
  if (relook && !remark && next.text === cur.text && next.pinned === cur.pinned && !rekind) { const now = await relooked(ctx, cur, look, input.expectedWorkspace); return { note: view(now), undo: undoCover(cur, now) }; }
  if ((remark || relook) && next.text === cur.text && next.pinned === cur.pinned && !rekind) {
    if (!await swapNote(ctx, cur, next, input.expectedWorkspace)) throw input.expectedUpdatedAt === undefined ? BUSY : changedSince();
    return { note: view(next) };
  }
  if (next.text !== cur.text || next.pinned !== cur.pinned || rekind) {
    // Baton (labs): who wrote the text last, so an open pane can hold an agent's edit; and an agent's text that anyone
    // else writes over is always kept in History, so an edit a pane held and never took is not lost. So are the person's words an agent
    // takes out or changes, however short ago they were written.
    const agent = byAgent(ctx.actor);
    const kept = next.text !== cur.text ? await revs.keep(ctx, cur, next.text, input.expectedWorkspace, false, (cur.editedBy === "agent" ? !agent : agent && !onlyAdds(cur.text, next.text)) || input.keepVersion === true) : null;
    // Always later than before, so that whoever read the note in this same millisecond sees that it changed.
    next.updatedAt = Math.max(Date.now(), cur.updatedAt + 1);
    next = stampWriter(cur, next, agent);
    if (!await swapNote(ctx, cur, next, input.expectedWorkspace)) throw input.expectedUpdatedAt === undefined ? BUSY : changedSince();
    // A pin is a place: unpinning ends it, so the kept spot goes with it.
    if (cur.pinned && !next.pinned) await forgetSpot(ctx, id);
    await publishSidebar(ctx);
    // A change to the text alone can be taken back from the bar, when a kept version holds the text before it.
    // So can a pin or another kind alone.
    if (next.text === cur.text && !remark) return { note: view(next), undo: undoLook(cur, next) };
    const undo = kept && next.pinned === cur.pinned && !rekind && !remark ? undoText(kept, cur.text, next) : null;
    if (undo) return { note: view(next), undo };
  }
  return { note: view(next) };
}

/** Said when a note is made while a team's place is open. */
export const OWN_NOTE = "Saved to your own notes, on this device. Only you see it.";

const worker: WorkerActions<NotesActions & MoveActions & OffersData> = withWholeText(defineWorker<NotesActions & MoveActions & OffersData>({
  async "notes.create.v1"(input, ctx) { return (await createNote(input, ctx)) as CreatedNote; },

  async "notes.list.v1"(input, ctx) {
    const limit = clampLimit(input?.limit, LISTED, LISTED_MOST);
    const by = ctx.settings?.sort === "title" ? "title" : "recent";
    const pinnedOnly = input?.pinned === true;
    const kind = optionalKind(input?.kind);
    // The index orders by recency only, so a title sort ranks the library itself. It can narrow to a kind, so that
    // `limit` counts the notes of that kind and not the newest notes of any kind; where it cannot (an older host),
    // `indexedLive` says so and the library is ranked here, to the same answer.
    // The index answers at most 500 rows; a longer list is ranked here too.
    const order = pinnedOnly ? "pinnedOnly" : "pinnedFirst";
    const indexed = by === "recent" && limit <= 500 ? await indexedLive(ctx, order, limit, true, kind) : undefined;
    const notes = indexed?.notes ?? (await listNotes(ctx, by, limit, pinnedOnly, kind));
    if (input?.total !== true) return { notes: notes.map(view) };
    // How many there are in all, so that a list can say it is not all of them.
    const total = indexed?.total ?? (notes.length < limit ? notes.length : (await indexedLive(ctx, order, 1, false, kind))?.total ?? (kind ? undefined : (await newestLive(ctx, 1, pinnedOnly)).total));
    return { notes: notes.map(view), ...(total === undefined ? {} : { total }) };
  },

  async "notes.search.v1"(input, ctx) {
    if (typeof input?.query !== "string") throw Object.assign(new Error('"query" must be a string'), { code: "invalid_input" });
    return { notes: await search(ctx, input.query, clampLimit(input.limit, 50, 200), optionalKind(input.kind)) };
  },

  /** One note by id, for the Agent's chip of the note beside its chat. Read only; a note in Trash is not reached. */
  async "notes.get.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to read."), { code: "conflict" });
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw noNote(id);
    if (isTrashed(cur)) throw inTrash("That note is in Trash, so it can't be read. Restore it first.");
    return { note: view(cur) };
  },
  /** Open to-dos that name a date, for Schedule to show on their day. The whole library, a window at a time; read only. */
  async "notes.todos.dated.v1"(input, ctx) {
    const day = (v: unknown, what: string): string => {
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || dayOf(dateOf(v)) !== v) throw Object.assign(new Error(`"${what}" must be a day, like 2026-12-31`), { code: "invalid_input" });
      return v;
    };
    const from = day(input?.from, "from"), to = day(input?.to, "to");
    const today = input?.today === undefined ? dayOf(new Date()) : day(input.today, "today");
    const all: DatedTodo[] = [];
    await eachWindow(manyReader(ctx), await opening(ctx), (rows) => {
      all.push(...datedTodos(rows.map((row) => row.value).filter((n): n is Note => isNote(n) && !isTrashed(n) && typeof n.text === "string"), today, from, to));
    });
    all.sort((a, b) => a.due.localeCompare(b.due));
    return { todos: all.slice(0, DATED_MOST), more: all.length > DATED_MOST };
  },
  "notes.meeting.find.v1": (input, ctx) => findMeeting(input, ctx, meetingStore(ctx)),
  // Whether this is a team's place, and which note its members share for a meeting: from the copy this device keeps of their room.
  async "notes.meeting.team.v1"(input, ctx) {
    const { key } = meetingOf(input, 0), team = key.startsWith("me:") ? null : teamCopyOf(ctx.context);
    if (!team) return { team: false };
    const id = teamMeetingId(key), at = `${team.entries}${id}`, got = await manyReader(ctx)([team.removed, at]);
    if (got.get(team.removed) === true) return { team: false };
    const note = teamNote(got.get(at));
    if (!note) return { team: true };
    if (input?.todos !== true) return { team: true, noteId: id };
    const todos = todosIn([{ id, text: note.text }], dayOf(new Date())).slice(0, TEAM_TODOS_MOST);
    return { team: true, noteId: id, todos: todos.map((t) => ({ text: t.shown.slice(0, TEAM_TODO_CHARS), ...(t.due ? { due: t.due } : {}) })) };
  },
  "notes.meeting.start.v1": (input, ctx) => startMeeting(input, ctx, meetingStore(ctx)),
  "notes.meeting.add.v1": (input, ctx) => addToMeeting(input, ctx, meetingStore(ctx)),
  "notes.meeting.undo.v1": (input, ctx) => undoAdd(input, ctx, meetingStore(ctx)),
  "notes.board.source.v1": (input, ctx) => decisionOrigin(input, ctx, manyReader(ctx)),
  /** To-dos ticked since a moment, as far as the notes' kept versions prove it (todos/ticked.ts), for Check-ins to offer. Read only. */
  async "notes.todos.ticked.v1"(input, ctx) {
    const since = input?.since;
    if (typeof since !== "number" || !Number.isFinite(since) || since < 0) throw Object.assign(new Error('"since" must be a time in milliseconds'), { code: "invalid_input" });
    const today = dayOf(new Date()), read = manyReader(ctx);
    const all: TickedTodo[] = [];
    // Only the notes that can hold one are kept while the library is read, newest first; then their versions are read.
    const mine: Pick<Note, "id" | "text" | "updatedAt">[] = [];
    await eachWindow(read, await opening(ctx), (rows) => {
      for (const { value: n } of rows) if (isNote(n) && !isTrashed(n) && mayHoldTicked(n, since)) mine.push({ id: n.id, text: n.text, updatedAt: n.updatedAt });
      mine.sort((a, b) => b.updatedAt - a.updatedAt).splice(TICKED_NOTES);
    });
    for (let i = 0; i < mine.length; i += MANY_BATCH) {
      const window = mine.slice(i, i + MANY_BATCH), kept = await read(window.map((n) => REV_PREFIX + n.id));
      for (const n of window) {
        const list = kept.get(REV_PREFIX + n.id), found = Array.isArray(list) ? tickedSince(n, list as Revision[], since, today) : [];
        all.push(...found);
      }
    }
    return { todos: all.slice(0, TICKED_MOST), more: all.length > TICKED_MOST };
  },
  /** Every open to-do, or the ones in notes left alone for a while. Read as the dated ones are: the whole library, read only. */
  async "notes.todos.open.v1"(input, ctx) {
    const now = Date.now();
    const ask = openAsk(input, now);
    const all: OpenTodo[] = [];
    await eachWindow(manyReader(ctx), await opening(ctx), (rows) => { all.push(...openTodos(liveIn(rows), ask, dayOf(new Date(now)))); });
    return openAnswer(all, ask.limit);
  },
  /** Open to-dos that name someone on an event, for the event's dialog in Schedule (todos/about.ts). The whole library, read only. */
  async "notes.todos.about.v1"(input, ctx) {
    if (!mayAskAbout(ctx.actor, ctx.task)) throw Object.assign(new Error("Only Schedule and you can ask what is open with someone. Use notes.todos.open.v1."), { code: "forbidden" });
    const { people, limit } = aboutAsk(input), all: AboutFound[] = [];
    const days = meetingDays((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: MEETING_KEY }))?.value);
    await eachWindow(manyReader(ctx), await opening(ctx), (rows) => { all.push(...todosAbout(liveIn(rows), people, days)); });
    return aboutAnswer(all, limit);
  },
  /**
   * Text added to a running note (append.ts), by its id or its title. Saved by the update and create actions themselves, so
   * an earlier version is kept, what they refuse is refused and the undo is theirs. The update names the note as it was read;
   * when someone else saved in between, the note is read again and the text added to what it says now.
   */
  async "notes.append.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
    const ask = appendAsk(input);
    const guard = input.expectedWorkspace === undefined ? {} : { expectedWorkspace: input.expectedWorkspace };
    let id = ask.title === undefined ? requireId(ask.id) : (await noteTitled(ctx, ask.title))?.id;
    if (id === undefined) {
      const text = newRunningNote(ask), agreed = await idTogether(ctx, NEW_KEY + markOf(foldName(ask.title ?? ""))), taken = await createNote({ text, kind: "note", ...guard }, ctx, agreed);
      const other = taken ? null : await kv.get(ctx, agreed, input.expectedWorkspace);
      // Another ask made it a moment ago: this one adds to it, below. One that went to Trash or got another name since is not it any more.
      if (other && !isTrashed(other) && foldedTitle(other.text) === foldName(ask.title ?? "")) id = agreed;
      const made = id === undefined ? taken ?? await worker["notes.create.v1"]({ text, kind: "note", ...guard }, ctx) : undefined;
      // More may be added to it and taken out again: then it reads as it was made, and its undo still knows it by that.
      if (made) return { id: made.id, created: true, note: made.note, ...(made.undo ? { undo: made.undo } : {}) };
    }
    if (id === undefined) throw noNote("");
    for (let attempt = 1; ; attempt++) {
      const cur = await kv.get(ctx, id, input.expectedWorkspace);
      if (!cur) throw noNote(id);
      // A note in Trash still answers as before: the update below says that it is there.
      const add = ask.once && !isTrashed(cur) ? { ...ask, text: notYetIn(cur.text, ask.text) } : ask;
      if (!add.text.trim()) return { id, created: false, note: view(cur) };
      try {
        const put = appendPut(cur.text, add), lines = linesHint(cur.text, put);
        const saved = await worker["notes.update.v1"]({ id, text: put.text, expectedUpdatedAt: cur.updatedAt, ...guard, ...(ask.replace ? { keepVersion: true } : {}) }, ctx);
        const undo = lines ? undoAppend(id, saved.note.updatedAt, saved.note.text, lines) : saved.undo;
        return { id, created: false, note: saved.note, ...(undo ? { undo } : {}) };
      } catch (e) {
        if ((e as Error)?.message !== CHANGED_SINCE || attempt === APPEND_ATTEMPTS) throw e;
      }
    }
  },
  /** Takes the lines one append added out again (appendUndo.ts), and leaves the rest. Saved by the update action, with its rules. */
  async "notes.append.undo.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
    const id = requireId(input?.id), added = addedLines(input);
    for (let attempt = 1; ; attempt++) {
      const cur = await kv.get(ctx, id, input.expectedWorkspace);
      if (!cur) throw Object.assign(new Error(NOTE_GONE), { code: "not_found" });
      if (isTrashed(cur)) throw Object.assign(new Error("That note is in Trash, so it was left as it is."), { code: "conflict" });
      if (agentsOnlyRead(cur) && !fromPerson(ctx.actor)) throw Object.assign(new Error(ONLY_READ), { code: "forbidden" });
      const left = takeOut(cur.text, added, cur.updatedAt === added.updatedAt);
      if ("why" in left) throw Object.assign(new Error(left.why), { code: "conflict" });
      try {
        const { note, undo } = await worker["notes.update.v1"]({ id, text: left.text, expectedUpdatedAt: cur.updatedAt, ...(input.expectedWorkspace === undefined ? {} : { expectedWorkspace: input.expectedWorkspace }), keepVersion: true }, ctx);
        return { note, removed: true, ...(undo ? { undo } : {}) };
      } catch (e) {
        if ((e as Error)?.message !== CHANGED_SINCE || attempt === APPEND_ATTEMPTS) throw e;
      }
    }
  },
  /** A new note from one that is there (copyNote.ts), saved by the create action itself, so its undo is that one's. */
  async "notes.copy.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
    const ask = copyAsk(input);
    const cur = await kv.get(ctx, requireId(input?.id), input.expectedWorkspace);
    if (!cur) throw noNote(input.id);
    if (isTrashed(cur)) throw inTrash("That note is in Trash, so it can't be copied. Restore it first.");
    const made = await worker["notes.create.v1"]({ text: copiedText(cur.text, ask), kind: kindOf(cur), look: lookOf(cur), ...(input.expectedWorkspace === undefined ? {} : { expectedWorkspace: input.expectedWorkspace }) }, ctx);
    return { id: made.id, note: made.note, ...(made.undo ? { undo: made.undo } : {}) };
  },
  async "notes.show.v1"(input, ctx) {
    const way = wayOf(input?.as), title = typeof input?.title === "string" ? input.title.trim() : "";
    const id = input?.id === undefined && title ? noteCalled(title, (await worker["notes.search.v1"]({ query: title, limit: 100 }, ctx)).notes).id : requireId(input?.id);
    const cur = await kv.get(ctx, id);
    if (!cur) throw noNote(id);
    if (isTrashed(cur)) throw inTrash("That note is in Trash. Restore it first, then show it.");
    if ((way === "slides" || way === "aloud") && !cur.text.trim()) throw Object.assign(new Error("That note has no words yet."), { code: "invalid_input" });
    await ctx.cap("shell.views", "open", { viewId: "main", params: showParams(id, way, Date.now()) });
    return { shown: true, id, title: titleOf(cur.text), as: way };
  },
  /** The notes nobody has changed for a while, the longest first (unchanged.ts). The whole library, a window at a time; read only. */
  async "notes.unchanged.v1"(input, ctx) {
    const now = Date.now(), ask = unchangedAsk(input, now);
    const all: UnchangedNote[] = [];
    await eachWindow(manyReader(ctx), await opening(ctx), (rows) => { all.push(...unchangedIn(liveIn(rows), ask)); });
    return unchangedAnswer(all, ask);
  },
  "notes.update.v1": (input, ctx) => again((attempt) => updateNote(attempt === 1 ? input : { ...input, keepVersion: true }, ctx)),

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

  /** Open to-dos across the notes edited last: today's and overdue first, each with a box that ticks its line. */
  async "notes.widget.todos.v1"(input, ctx) {
    const today = dayOf(new Date()), limit = clampLimit(input?.limit, 8, 20);
    const one = await chosenNote(ctx, input?.note);
    if (one) return todosWidget(todosIn([one], today), today, { limit, note: { id: one.id, title: titleOf(one.text) } });
    const { todos, more } = await recentTodos(ctx, today);
    return todosWidget(todos, today, { limit, more, gone: !!input?.note });
  },

  /** What "Choose what it shows…" offers for that widget: the notes edited last that have open to-dos, and the one chosen now. */
  async "notes.widget.todoNotes.v1"(input, ctx) {
    const today = dayOf(new Date()), find = typeof input?.find === "string" ? input.find.trim() : "";
    if (find) return { choices: noteChoices(todosIn(await foundNotes(ctx, find), today)) };
    const [{ todos, more }, one] = [await recentTodos(ctx, today), await chosenNote(ctx, input?.note)];
    const choices = noteChoices(todos);
    const all = one && !choices.some((c) => c.value === one.id) ? [{ value: one.id, label: titleOf(one.text), hint: "0 open" }, ...choices.slice(0, 99)] : choices;
    return { choices: all, ...(more || choices.length > 99 ? { more: true as const } : {}), ...(all.length ? {} : { none: "Write “- [ ]” before a line in a note, and you can show only that note's to-dos." }) };
  },

  /** One note (onenote/widget.ts): its first lines, its open to-dos and a box that adds a line. */
  async "notes.widget.one.v1"(input, ctx) {
    return oneNoteWidget(await chosenNote(ctx, input?.note), !!input?.note, dayOf(new Date()));
  },

  /** What "Choose what it shows…" offers for that widget: the notes edited last, and the one chosen now. */
  async "notes.widget.notes.v1"(input, ctx) {
    const find = typeof input?.find === "string" ? input.find.trim() : "";
    if (find) return { choices: oneNoteChoices(await foundNotes(ctx, find)) };
    const { notes, total } = (await indexedLive(ctx, "updated", 100, false)) ?? (await newestLive(ctx, 100, false));
    const one = await chosenNote(ctx, input?.note);
    const choices = oneNoteChoices(one && !notes.some((n) => n.id === one.id) ? [one, ...notes.slice(0, 99)] : notes);
    return { choices, ...(total > notes.length ? { more: true as const } : {}), ...(choices.length ? {} : { none: "Write a note in Notes, and you can keep it in view here." }) };
  },

  // The days' notes (today/serve.ts): write on a day, read the days back, and the Journal widget.
  "notes.day.add.v1": (input, ctx) => addToDay(input, days(ctx, input?.expectedWorkspace)),
  "notes.days.list.v1": (input, ctx) => listDays(input, days(ctx, input?.expectedWorkspace)),
  async "notes.widget.journal.v1"(_input, ctx) {
    const store = days(ctx), today = dayOf(new Date()), kept = dayBook(await store.book());
    // Day notes that came from elsewhere are known by their titles until one is opened here.
    const book = Object.keys(kept.notes).length ? kept : { ...kept, notes: Object.fromEntries(dayNotes(kept, await store.all(), () => true).map((d) => [d.day, d.id])) };
    return journalWidget(book, await store.read(widgetDays(book, today).map((d) => book.notes[d] ?? "")), today);
  },

  /** Add a line at the end of one note, written as the line it follows (a to-do after to-dos). Saved by the append, which answers with the way back. */
  async "notes.line.add.v1"(input, ctx) {
    const words = typeof input?.text === "string" ? input.text.replace(/\s+/g, " ").trim() : "";
    if (!words) throw Object.assign(new Error("Write something to add."), { code: "invalid_input" });
    const cur = await kv.get(ctx, requireId(input?.id), input.expectedWorkspace);
    if (!cur) throw Object.assign(new Error("That note is no longer here."), { code: "not_found" });
    if (isTrashed(cur)) throw inTrash(IN_TRASH);
    return worker["notes.append.v1"]({ id: cur.id, text: lineLike(cur.text, words), ...(input.expectedWorkspace === undefined ? {} : { expectedWorkspace: input.expectedWorkspace }) }, ctx);
  },

  /** Tick (or untick) one line of a note, by its words: a note that no longer has them is left as it is. */
  "notes.todo.set.v1": (input, ctx) => onItsLine(async () => {
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw Object.assign(new Error("That note is no longer here."), { code: "not_found" });
    if (isTrashed(cur)) throw inTrash(IN_TRASH);
    const text = tickIn(cur.text, input);
    // The note's own update keeps the version before, says who wrote it and refuses a note that changed since this read.
    const { note } = await worker["notes.update.v1"]({ id, text, expectedUpdatedAt: cur.updatedAt, expectedWorkspace: input.expectedWorkspace }, ctx);
    return { note, undo: undoTick(input, text) };
  }),

  /** Change the words of one open to-do, found by what it said: how the widget moves its date to another day, and moves it back. */
  "notes.todo.reword.v1": (input, ctx) => onItsLine(async () => {
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw Object.assign(new Error("That note is no longer here."), { code: "not_found" });
    if (isTrashed(cur)) throw inTrash(IN_TRASH);
    const text = rewordIn(cur.text, input);
    const { note } = await worker["notes.update.v1"]({ id, text, expectedUpdatedAt: cur.updatedAt, expectedWorkspace: input.expectedWorkspace }, ctx);
    return { note, undo: undoReword(input, text) };
  }),

  /** One more to-do in the note kept for them; that note is made on the first one, and again if it was put in Trash. */
  async "notes.todo.add.v1"(input, ctx) {
    const today = dayOf(new Date());
    // The widget's box sends the day apart from the words. Like `id` it is not in the manifest: a person writes it in the words.
    if (input?.day !== undefined && (typeof input.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.day) || dayOf(dateOf(input.day)) !== input.day)) throw Object.assign(new Error('"day" must be a date like 2026-12-25'), { code: "invalid_input" });
    const words = input?.day === undefined ? todoWords(input?.text) : wordsWithDay(todoWords(input.text), input.day, today);
    // To a note that is named, as the widget does when it shows one note: only there, never in the To-dos note instead. The manifest does
    // not list `id`: the command bar draws every listed field as a box, and nobody can type one.
    if (input?.id !== undefined) return onItsLine(async () => {
      const named = await kv.get(ctx, requireId(input.id), input.expectedWorkspace);
      if (!named) throw Object.assign(new Error("That note is no longer here."), { code: "not_found" });
      if (isTrashed(named)) throw inTrash(IN_TRASH);
      const { note } = await worker["notes.update.v1"]({ id: named.id, text: withTodo(named.text, words), expectedUpdatedAt: named.updatedAt, expectedWorkspace: input.expectedWorkspace }, ctx);
      return { note, undo: undoTodo(note, words) };
    });
    // Several may add at once, and the first one of all makes the note: each reads it again until its own line is in.
    for (let attempt = 1; ; attempt++) {
      const kept = (await ctx.cap<{ value?: { id?: unknown } | null }>("storage.kv", "get", { key: TODO_NOTE_KEY }))?.value?.id;
      const cur = typeof kept === "string" ? await kv.get(ctx, kept, input.expectedWorkspace) : null;
      if (cur && !isTrashed(cur)) {
        try {
          const { note } = await worker["notes.update.v1"]({ id: cur.id, text: withTodo(cur.text, words), expectedUpdatedAt: cur.updatedAt, expectedWorkspace: input.expectedWorkspace }, ctx);
          return { note, undo: undoTodo(note, words) };
        } catch (e) {
          if ((e as Error)?.message !== CHANGED_SINCE || attempt === APPEND_ATTEMPTS) throw e;
          continue;
        }
      }
      const agreed = await idTogether(ctx, TODO_NEW_KEY), there = await kv.get(ctx, agreed, input.expectedWorkspace);
      // Made a moment ago and gone to Trash since: then a new one, under an id of its own.
      const made = await createNote({ text: newTodoNote(words), expectedWorkspace: input.expectedWorkspace }, ctx, there && isTrashed(there) ? undefined : agreed);
      await ctx.cap("storage.kv", "set", { key: TODO_NOTE_KEY, value: { id: made?.id ?? agreed } });
      if (made) return { note: made.note, undo: undoTodo(made.note, words, true) };
      if (attempt === APPEND_ATTEMPTS) throw changedSince();
    }
  },

  /** Take one open to-do out again, found by what it says: how one just added is undone. A note made for it goes to Trash with its last one. */
  "notes.todo.remove.v1": (input, ctx) => onItsLine(async () => {
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw Object.assign(new Error("That note is no longer here."), { code: "not_found" });
    if (isTrashed(cur)) throw inTrash(IN_TRASH);
    const left = withoutTodo(cur.text, input);
    const { undo } = left.bare
      ? await worker["notes.delete.v1"]({ id, expectedUpdatedAt: cur.updatedAt, expectedWorkspace: input.expectedWorkspace }, ctx)
      : await worker["notes.update.v1"]({ id, text: left.text, expectedUpdatedAt: cur.updatedAt, expectedWorkspace: input.expectedWorkspace, keepVersion: true }, ctx);
    return { removed: true, ...(undo ? { undo } : {}) };
  }),

  async "notes.launcher.search.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    const notes = query ? await search(ctx, query, LAUNCHER_NOTES) : ((await indexedLive(ctx, "pinnedFirst", LAUNCHER_NOTES, true))?.notes ?? (await listNotes(ctx, "recent", LAUNCHER_NOTES, false))).map(view);
    return searchScreen(notes, query);
  },

  async "notes.revisions.list.v1"(input, ctx) {
    const id = requireId(input?.id);
    if (!await kv.get(ctx, id)) throw noNote(id);
    return { revisions: (await revs.get(ctx, id)).slice().reverse().map(revisionView) };
  },

  "notes.revisions.restore.v1": (input, ctx) => again(async () => {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
    const id = requireId(input?.id);
    const revisionId = requireRevisionId(input?.revisionId);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw noNote(id);
    mayChange(cur, ctx);
    if (isTrashed(cur)) throw inTrash(IN_TRASH);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== cur.updatedAt && (input.expectedMark === undefined || markOf(cur.text) !== input.expectedMark)) throw changedSince();
    const rev = (await revs.get(ctx, id, input.expectedWorkspace)).find((r) => r.id === revisionId);
    if (!rev) throw Object.assign(new Error("That revision is no longer kept. Notes keeps the last 10 versions of each note."), { code: "not_found" });
    if (rev.text === cur.text) return { note: view(cur), restored: false };
    // the text being replaced becomes a revision too, so a restore can itself be undone
    const kept = await revs.keep(ctx, cur, rev.text, input.expectedWorkspace, true);
    const next: Note = stampWriter(cur, { ...cur, text: rev.text, updatedAt: Math.max(Date.now(), cur.updatedAt + 1) }, byAgent(ctx.actor));
    if (!await swapNote(ctx, cur, next, input.expectedWorkspace)) throw input.expectedUpdatedAt === undefined ? BUSY : changedSince();
    ctx.log("restored revision", id, revisionId);
    await publishSidebar(ctx);
    const undo = kept ? undoText(kept, cur.text, next) : null;
    return undo ? { note: view(next), restored: true, undo } : { note: view(next), restored: true };
  }),

  "notes.delete.v1": (input, ctx) => again(async () => {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) return { deleted: false };
    mayChange(cur, ctx);
    // An undo from the bar names the note as the change left it: one edited since is left alone.
    // One an append made may have been added to and be back as it was made since: then it is still that note (`expectedMark`).
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== cur.updatedAt && (cur.pinned || input.permanent === true || typeof input.expectedMark !== "string" || markOf(cur.text) !== input.expectedMark)) throw changedSince();
    if (input.expectedTrashedAt !== undefined) {
      const expected = input.expectedTrashedAt;
      if (input.permanent !== true || !Number.isSafeInteger(expected) || expected < 0) throw Object.assign(new Error("A reviewed deletion needs its original Trash timestamp."), { code: "invalid_input" });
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
      if (result?.swapped === true) { await forgetSpot(ctx, id); await forgetHeld(ctx, id); }
      return { deleted: result?.swapped === true };
    }
    if (input.permanent !== true) {
      // Deleting moves the note to Trash. A note already there is not deleted again: only `permanent` removes it for good.
      if (isTrashed(cur)) return { deleted: false };
      const trashedAt = Date.now();
      if (!await swapNote(ctx, cur, { ...cur, trashedAt }, input.expectedWorkspace)) throw BUSY;
      ctx.log("trashed", id);
      await publishSidebar(ctx);
      return { deleted: true, undo: undoTrash(cur, trashedAt) };
    }
    await ctx.cap("storage.kv", input.expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key: KEY_PREFIX + id, expectedWorkspace: input.expectedWorkspace });
    try { await ctx.cap("storage.kv", input.expectedWorkspace === undefined ? "delete" : "deleteGuarded", { key: REV_PREFIX + id, expectedWorkspace: input.expectedWorkspace }); }
    catch (e) { ctx.log("revisions not removed", String((e as Error)?.message ?? e)); }
    await forgetSpot(ctx, id);
    await forgetHeld(ctx, id);
    ctx.log("deleted", id);
    if (!isTrashed(cur)) await publishSidebar(ctx);
    return { deleted: true };
  }),

  "notes.restore.v1": (input, ctx) => again(async () => {
    if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
    const id = requireId(input?.id);
    const cur = await kv.get(ctx, id, input.expectedWorkspace);
    if (!cur) throw Object.assign(new Error(`No note with id ${id}. It may have been deleted permanently.`), { code: "not_found" });
    if (!isTrashed(cur)) return { note: view(cur), restored: false };
    mayChange(cur, ctx);
    // Everything else comes back as it was: text, pin, history and the time it was last edited.
    const { trashedAt: _trashedAt, ...next } = cur;
    const expected = input.expectedTrashedAt;
    if (expected !== undefined) {
      const changed = () => Object.assign(new Error("This note changed in Trash after that action. Review it in Trash before restoring."), { code: "conflict" });
      if (!Number.isSafeInteger(expected) || expected < 0 || cur.trashedAt !== expected) throw changed();
      const key = KEY_PREFIX + id;
      const result = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
        expectedWorkspace: input.expectedWorkspace ?? ctx.context.workspace,
        checks: { [key]: { present: true, value: cur } },
        entries: { [key]: next },
      }).catch(e => {
        if (unsupported(e)) throw Object.assign(new Error("Update Mini to use Undo here, or review the note in Trash and restore it manually."), { code: "conflict" });
        throw e;
      });
      if (result?.swapped !== true) throw changed();
    } else {
      if (!await swapNote(ctx, cur, next, input.expectedWorkspace)) throw BUSY;
    }
    ctx.log("restored", id);
    await publishSidebar(ctx);
    return { note: view(next), restored: true, undo: undoRestore(next) };
  }),

  async "notes.trash.list.v1"(input, ctx) {
    return { notes: (await listNotes(ctx, "trash", clampLimit(input?.limit, LISTED, LISTED_MOST), false, optionalKind(input?.kind))).map(view) };
  },

  // A note as a file (portable.ts). Reads the note and answers the file's name and text; whoever asked saves it. A note in
  // Trash can still be exported: it is the person's text until it is deleted for good.
  async "notes.export.v1"(input, ctx) {
    const id = requireId(input?.id);
    const format = exportFormat(input?.format);
    const note = await kv.get(ctx, id);
    if (!note) throw noNote(id);
    if (isTrashed(note)) throw inTrash("That note is in Trash, so it can't be saved as a file. Restore it first.");
    return exportNote(note, format);
  },

  // Many notes as Markdown files, a bounded piece at a time (backup.ts), in the order of their ids, which never changes: a
  // note edited between two calls is neither missed nor given twice. Read only; notes in Trash are left out.
  async "notes.backup.v1"(input, ctx) {
    const ask = backupAsk(input, Date.now());
    const page = backupPage(ask);
    await bringStore(ctx).after(ask.cursor, (n) => n.updatedAt < ask.since || page.offer(n), page.passOver);
    return page.answer();
  },

  // Notes from other tools, read from their files by the window (bring/), and every note out in a form that comes back the same.
  "notes.import.check.v1": (input, ctx) => importCheck(input, ctx, bringStore(ctx)),
  "notes.import.add.v1": (input, ctx) => importAdd(input, ctx, bringStore(ctx)),
  "notes.import.undo.v1": (input, ctx) => importUndo(input, ctx, bringStore(ctx)),
  // Highlights from a Kindle, Readwise and others (highlights/): one note for each book, which grows with the next import.
  "notes.highlights.check.v1": (input, ctx) => checkWorks(input, ctx, bringStore(ctx)),
  "notes.highlights.add.v1": (input, ctx) => addWorks(input, ctx, bringStore(ctx), recordOf),
  "notes.export.all.v1": (input, ctx) => exportAll(input, bringStore(ctx)),

  // `.md` files as new plain notes (portable.ts). Every file ends as a note or in `skipped` with a reason; no note is
  // ever written over. A file whose text is already a note here is skipped and named, unless `duplicates` is "keep".
  async "notes.import.v1"(input, ctx) {
    if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
    const files: unknown = input?.files;
    if (!Array.isArray(files) || !files.length) throw Object.assign(new Error('"files" must be a list of files, each with its name and its text'), { code: "invalid_input" });
    if (files.length > IMPORT_MAX_FILES) throw Object.assign(new Error(`"files" holds more than ${IMPORT_MAX_FILES} files. Import them ${IMPORT_MAX_FILES} at a time.`), { code: "invalid_input" });
    if (input.duplicates !== undefined && input.duplicates !== "skip" && input.duplicates !== "keep") throw Object.assign(new Error('"duplicates" must be skip or keep'), { code: "invalid_input" });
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
      const note: Note = { id: newId(now + at), text: r.text, pinned: false, createdAt: now, updatedAt: now, ...(r.look ? { look: r.look } : {}) };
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

  // "Take notes beside this" (beside/): the note a page or PDF writes into, for the Browser and the Reader.
  "notes.beside.find.v1": (input, ctx) => findBeside(input, ctx, besideStore(ctx)),
  "notes.beside.add.v1": (input, ctx) => addBeside(input, ctx, besideStore(ctx)),
  "notes.beside.undo.v1": (input, ctx) => undoBeside(input, ctx, besideStore(ctx)),

  // "Kept about this" (about/match.ts): what is kept about a web page, an Agent chat or a document. A document is
  // looked up through the index (a note cites it by writing its path); a page or a chat reads the whole library a
  // window at a time, as a search does without the index: the index knows a note's words and kind, not the address
  // it was kept from or the chat that made it. Only the rows it answers with are held. The Reader, and no other caller,
  // also hears what each note quotes from the document it asks about (about/echoes.ts).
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
    }, readsEchoes(ctx.actor, ctx.task));
  },

  // What a note is called, for links between items of different apps (developer/linked-items.md): this device's notes, and in a team's
  // place the copy it keeps of the team's. A title and no more: what a note says is read with notes.get.v1.
  async "notes.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const ask = parseLinkedAsk(input), found: (LinkedItem & { at: number })[] = [], team = teamCopyOf(ctx.context);
    const teams = team && (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: team.removed }))?.value !== true ? team : null;
    const add = (n: unknown, key: (id: string) => string, detail?: string) => {
      if (isNote(n) && !isTrashed(n) && typeof n.text === "string") found.push({ key: key(n.id), title: titleOf(n.text), kind: "Note", at: n.updatedAt, ...(detail ? { detail } : {}) });
    };
    const entry = (row: unknown) => { const e = row as { value?: unknown; tomb?: unknown } | null | undefined; return e?.tomb === true ? null : e?.value; };
    if ("keys" in ask) {
      const at = new Map(ask.keys.flatMap((k): [string, string][] => { const id = mineId(k); return id ? [[KEY_PREFIX + id, k]] : teams ? [[teams.entries + k, k]] : []; }));
      for (const [key, value] of await readMany(ctx, [...at.keys()])) if (key.startsWith(KEY_PREFIX)) add(value, mineKey); else add(entry(value), (id) => id, teams?.name);
    } else {
      await eachWindow(manyReader(ctx), await opening(ctx), (rows) => { for (const r of rows) add(r.value, mineKey); });
      if (teams) await eachWindow(manyReader(ctx), await opening(ctx, teams.entries), (rows) => { for (const r of rows) add(entry(r.value), (id) => id, teams.name); });
      found.sort((a, b) => b.at - a.at);
    }
    return linkedItems(input, found);
  },

  // Which pages the notes name (about/pageLinks.ts), for the Browser alone: the whole library a window at a time, as above. In a
  // team workspace or project also the team's notes, from the copy this device keeps of their room: the room is not opened.
  async "notes.page.links.v1"(_input, ctx) {
    if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };
    const found = notePageLinks();
    await eachWindow(manyReader(ctx), await opening(ctx), (rows) => found.offer(rows.map((row) => row.value)));
    const team = teamCopyOf(ctx.context);
    // A copy kept from before this person's access was taken away is not theirs to see.
    if (team && (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: team.removed }))?.value !== true) {
      await eachWindow(manyReader(ctx), await opening(ctx, team.entries), (rows) => found.offerTeam(rows.map((row) => row.value), team.name));
    }
    return found.answer();
  },

  // Which records of the team's own apps the notes mention (teamrecords/mentions.ts), for Mini's window alone: it shows a record's notes
  // beside it, and tells the record's app nothing. The window hands over the team's notes as it just read them, as the person; without
  // them the copy this device keeps counts.
  async "notes.record.mentions.v1"(input, ctx) {
    moverOnly(ctx);
    if (typeof ctx.task === "string" && ctx.task) throw Object.assign(new Error("Only you can do this, in Mini's own window."), { code: "forbidden" });
    const found = noteMentions(), team = teamCopyOf(ctx.context);
    await eachWindow(manyReader(ctx), await opening(ctx), (rows) => found.mine(rows.map((row) => row.value)));
    if (team && Array.isArray(input?.team)) found.team(input.team);
    else if (team && (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: team.removed }))?.value !== true) {
      await eachWindow(manyReader(ctx), await opening(ctx, team.entries), (rows) => found.team(rows.map((row) => row.value)));
    }
    return found.answer();
  },

  // "Move or copy to another workspace" (move/steps.ts): asked by Mini's window alone, in either workspace.
  ...moveActions({
    note: (ctx, id) => kv.get(ctx, id), revs: (ctx, id) => revs.get(ctx, id),
    each: async (ctx, see) => eachWindow(manyReader(ctx), await opening(ctx), (rows) => { for (const n of liveIn(rows)) see(n); }),
    after: async (ctx, goneId) => { if (goneId) await forgetSpot(ctx, goneId); await publishSidebar(ctx); },
  }),

  ...offerData({
    async "team-notes"(ctx) {
      const room = await liveRoomHere<Note>(ctx, NOTES_ROOM, validNote);
      if (!room) return [];
      return room.entries
        .map((e) => e.value)
        .filter((n) => !isTrashed(n) && typeof n.text === "string")
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 500)
        .map((n) => ({
          id: n.id,
          title: titleOf(n.text),
          kind: kindOf(n),
          snippet: n.text.replace(/\s+/g, " ").trim().slice(0, 240),
          updatedAt: n.updatedAt || null,
        }));
    },
  }),
}));

export default worker;
