// The worker's side of bringing notes in and taking all of them out (`notes.import.check.v1`, `.add.v1`, `.undo.v1` and
// `notes.export.all.v1`). The window reads the files (read.ts) and sends notes; nothing it says is trusted here. Every write
// is one step in storage with the record that can take it back, so there is never a note no one can undo. Pure but for `ctx`.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, MAX_TEXT, agentsOnlyRead, fromPerson, isTrashed, newId, optionalKind, withKind, type Note } from "../core";
import { hasLook, lookOf } from "../look/model";
import { backupAsk, backupPage, type BackupAnswer, type BackupInput } from "../backup";
import { restoredWords, takeBackWorks } from "../highlights/serve";
import { miniFile } from "./miniFile";
import { CALL_NOTES, CHECK_MARKS, IMPORT_NOTES, LAST_KEY, MARK, TOOLS, callBytes, isTool, lengthForMark, markLength, markOf, noteIdOf, notesWord, realTime, undoWords, untouched, type AddInput, type AddOutput, type CheckInput, type CheckOutput, type Grown, type ImportRecord, type UndoInput, type UndoOutput } from "./model";

export interface BringStore {
  /** Every stored note, Trash included, a window at a time in the order of the ids. */
  each: (look: (notes: Note[]) => void) => Promise<void>;
  /** Every live note after this id, in the order of the ids, until `take` says stop. `pass` is given what stands there and can't be read as a note. */
  after: (id: string | undefined, take: (note: Note) => boolean, pass: (value: object | string | number | boolean) => void) => Promise<void>;
  read: (keys: string[]) => Promise<Map<string, unknown>>;
  publish: () => Promise<void>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The record as stored, or null when there is none or it is not one. */
export function recordOf(v: unknown): ImportRecord | null {
  if (!isObject(v) || typeof v.id !== "string" || !isTool(v.from) || typeof v.at !== "number" || !Array.isArray(v.notes)) return null;
  const notes = v.notes.filter((n): n is ImportRecord["notes"][number] => Array.isArray(n) && typeof n[0] === "string" && typeof n[1] === "number");
  const grown = (Array.isArray(v.grown) ? v.grown : []).filter((g): g is Grown => isObject(g) && typeof g.id === "string" && typeof g.mark === "string" && [g.updatedAt, g.was, g.at, g.length].every((n) => typeof n === "number"));
  const works = (Array.isArray(v.works) ? v.works : []).filter((w): w is NonNullable<ImportRecord["works"]>[number] => isObject(w) && typeof w.key === "string" && typeof w.had === "number" && typeof w.was === "string" && Array.isArray(w.ids));
  return { id: v.id, from: v.from, at: v.at, notes, ...(grown.length ? { grown } : {}), ...(works.length ? { works } : {}) };
}

function sameWorkspace(input: { expectedWorkspace?: string } | undefined, ctx: WorkerCtx): void {
  if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
}

export async function importCheck(input: CheckInput | undefined, ctx: WorkerCtx, store: BringStore): Promise<CheckOutput> {
  sameWorkspace(input, ctx);
  const marks: unknown = input?.marks ?? [];
  if (!Array.isArray(marks) || marks.length > CHECK_MARKS || !marks.every((m) => typeof m === "string" && MARK.test(m))) throw Object.assign(new Error(`"marks" must be a list of at most ${CHECK_MARKS} marks`), { code: "invalid_input" });
  const last = recordOf((await store.read([LAST_KEY])).get(LAST_KEY));
  const here = new Set<string>();
  if (marks.length) {
    const wanted = new Set<string>(marks), lengths = new Set(marks.map(markLength)), ids = new Map(marks.map((m: string) => [noteIdOf(m), m]));
    await store.each((notes) => {
      for (const n of notes) {
        if (isTrashed(n) || typeof n.text !== "string") continue;
        // One that an earlier import made counts as here also when it was edited since.
        const own = ids.get(n.id);
        if (own) here.add(own);
        // The mark is worked out only for a note of a length that is asked about: most of a library is passed by at once.
        if (!lengths.has(lengthForMark(n.text))) continue;
        const mark = markOf(n.text);
        if (wanted.has(mark)) here.add(mark);
      }
    });
  }
  return { here: [...here], ...(last ? { last: { id: last.id, from: last.from, at: last.at, count: last.notes.length + (last.grown?.length ?? 0) } } : {}) };
}

/** One note from the window as it is stored, or the reason it cannot be. */
function noteFrom(raw: unknown, now: number): { note: Omit<Note, "id">; mark: string } {
  if (!isObject(raw) || typeof raw.text !== "string") throw Object.assign(new Error('each of "notes" needs its "text"'), { code: "invalid_input" });
  const text = raw.text;
  if (!text.trim()) throw Object.assign(new Error("A note with no words in it cannot be imported."), { code: "invalid_input" });
  if (text.length > MAX_TEXT) throw Object.assign(new Error(`A note is too long (at most ${MAX_TEXT} characters)`), { code: "invalid_input" });
  const kind = optionalKind(raw.kind) ?? "note";
  const updatedAt = realTime(raw.updatedAt, now) ?? realTime(raw.createdAt, now) ?? now;
  const createdAt = Math.min(realTime(raw.createdAt, now) ?? updatedAt, updatedAt);
  return {
    mark: markOf(text),
    note: withKind<Omit<Note, "id">>({ text, pinned: raw.pinned === true, createdAt, updatedAt, ...(raw.agentAccess === "read" ? { agentAccess: "read" as const } : {}), ...(hasLook(lookOf(raw)) ? { look: lookOf(raw) } : {}) }, kind),
  };
}

/** Times a write is tried again when something else wrote at the same moment. */
const ATTEMPTS = 4;

export async function importAdd(input: AddInput, ctx: WorkerCtx, store: BringStore): Promise<AddOutput> {
  sameWorkspace(input, ctx);
  const raw: unknown = input?.notes;
  if (!Array.isArray(raw) || !raw.length || raw.length > CALL_NOTES) throw Object.assign(new Error(`"notes" must be a list of 1 to ${CALL_NOTES} notes`), { code: "invalid_input" });
  if (!isTool(input.from)) throw Object.assign(new Error(`"from" must be one of: ${Object.keys(TOOLS).join(", ")}`), { code: "invalid_input" });
  if (input.duplicates !== undefined && input.duplicates !== "skip" && input.duplicates !== "keep") throw Object.assign(new Error('"duplicates" must be skip or keep'), { code: "invalid_input" });
  if (input.import !== undefined && !/^i_[a-z0-9]{1,40}$/.test(String(input.import))) throw Object.assign(new Error('"import" must be the id the first call answered'), { code: "invalid_input" });
  const now = Date.now(), keep = input.duplicates === "keep";
  const asked = raw.map((n) => noteFrom(n, now));
  const id = input.import ?? `i_${newId(now).slice(2)}`;
  for (let attempt = 1; ; attempt++) {
    const read = await store.read([LAST_KEY, ...asked.map((n) => KEY_PREFIX + noteIdOf(n.mark))]);
    const stored = read.get(LAST_KEY), before = recordOf(stored);
    if (input.import !== undefined && before?.id !== input.import) throw Object.assign(new Error("Another import began, so this one stopped. The notes it added stay."), { code: "conflict" });
    const record: ImportRecord = input.import !== undefined && before ? { ...before, notes: [...before.notes] } : { id, from: input.from, at: now, notes: [] };
    const checks: Record<string, { present: boolean; value?: unknown }> = {}, entries: Record<string, unknown> = {};
    let here = 0;
    for (const [at, { note, mark }] of asked.entries()) {
      const own = KEY_PREFIX + noteIdOf(mark), there = read.get(own) as Note | undefined;
      let key = own;
      if (there && !isTrashed(there) && !keep) { here++; continue; }
      if (entries[own] !== undefined && !keep) { here++; continue; }
      // Its own place is taken: by a note that is still here (a copy was asked for), one that was edited before it went to Trash,
      // or a twin in this call. The copy gets a new id. A note taken back as it came is put back in its own place.
      if (entries[own] !== undefined || (there && (!isTrashed(there) || markOf(String(there.text)) !== mark))) key = KEY_PREFIX + newId(now + at) + at.toString(36);
      if (record.notes.length >= IMPORT_NOTES) throw Object.assign(new Error(`One import adds at most ${IMPORT_NOTES} notes. Import the rest in another go.`), { code: "invalid_input" });
      const made: Note = { id: key.slice(KEY_PREFIX.length), ...note };
      checks[key] = key === own && there ? { present: true, value: there } : { present: false };
      entries[key] = made;
      record.notes.push([made.id, made.updatedAt, ...(made.agentAccess ? [1 as const] : [])] as ImportRecord["notes"][number]);
    }
    const added = Object.keys(entries).length;
    if (!added) return { import: id, added, here };
    checks[LAST_KEY] = stored == null ? { present: false } : { present: true, value: stored };
    entries[LAST_KEY] = record;
    const { swapped } = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: ctx.context.workspace, checks, entries });
    if (swapped === true) {
      ctx.log("imported", added, "from", input.from);
      await store.publish();
      return { import: id, added, here, undo: { action: "notes.import.undo.v1", input: { import: id }, title: `Take back ${notesWord(record.notes.length)} from ${TOOLS[record.from]}` } };
    }
    if (attempt === ATTEMPTS) throw Object.assign(new Error("Notes changed while they were being added. Try again."), { code: "conflict" });
  }
}

/** Bytes of notes moved to Trash in one step: storage takes 4 MB, and each note is in it twice. */
const TRASH_BYTES = 1_200_000;
/** Notes read at once to take them back: as many as a search reads, so that very long ones still fit in the worker's memory. */
const TRASH_NOTES = 32;

/** Moves an import's notes to Trash, as deleting them by hand would. One that anyone changed since stays. */
export async function importUndo(input: UndoInput, ctx: WorkerCtx, store: BringStore): Promise<UndoOutput> {
  sameWorkspace(input, ctx);
  const stored = (await store.read([LAST_KEY])).get(LAST_KEY), record = recordOf(stored);
  if (!record || record.id !== input?.import) throw Object.assign(new Error("That import can no longer be taken back."), { code: "conflict" });
  const person = fromPerson(ctx.actor), now = Date.now();
  let removed = 0, stayed = 0;
  const trash = async (mine: ImportRecord["notes"]): Promise<void> => {
    for (let left = mine, attempt = 1; left.length; attempt++) {
      const read = await store.read(left.map(([id]) => KEY_PREFIX + id));
      const checks: Record<string, unknown> = {}, entries: Record<string, unknown> = {}, wait: ImportRecord["notes"] = [];
      let bytes = 0, staying = 0;
      for (const n of left) {
        const key = KEY_PREFIX + n[0], cur = read.get(key) as Note | undefined;
        // Gone or in Trash already: there is nothing to take back, and nothing that stayed.
        if (!cur || isTrashed(cur)) continue;
        if (!untouched(cur, n) || (agentsOnlyRead(cur) && !person)) { staying++; continue; }
        const size = callBytes(cur.text);
        if (bytes && bytes + size > TRASH_BYTES) { wait.push(n); continue; }
        bytes += size;
        checks[key] = { present: true, value: cur };
        entries[key] = { ...cur, trashedAt: now };
      }
      const moved = Object.keys(entries).length;
      const done = !moved || (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: ctx.context.workspace, checks, entries })).swapped === true;
      if (done) { removed += moved; stayed += staying; left = wait; attempt = 0; continue; }
      if (attempt >= ATTEMPTS) throw Object.assign(new Error("Notes changed while they were being taken back. Try again."), { code: "conflict" });
    }
  };
  for (let i = 0; i < record.notes.length; i += TRASH_NOTES) await trash(record.notes.slice(i, i + TRASH_NOTES));
  // Highlights that went into notes that were here (highlights/serve.ts).
  const more = record.works ? await takeBackWorks(record, ctx, store) : { restored: 0, stayed: 0 };
  stayed += more.stayed;
  await ctx.cap("storage.kv", "compareExchangeMany", { expectedWorkspace: ctx.context.workspace, checks: { [LAST_KEY]: { present: true, value: stored } }, deleteKeys: [LAST_KEY] });
  ctx.log("import taken back", removed, "stayed", stayed);
  if (removed || more.restored) await store.publish();
  return { removed, stayed, message: more.restored && !removed && !stayed ? restoredWords(more.restored).trim() : `${undoWords(removed, stayed)}${restoredWords(more.restored)}` };
}

/** Every note as a file that `readMiniFile` reads back exactly, a piece at a time as `notes.backup.v1` answers (Trash left out). */
export async function exportAll(input: BackupInput | undefined, store: BringStore): Promise<BackupAnswer> {
  const ask = backupAsk(input, Date.now()), page = backupPage(ask, miniFile);
  await store.after(ask.cursor, (n) => n.updatedAt < ask.since || page.offer(n), page.passOver);
  return page.answer();
}
