// The worker's side of bringing highlights in (`notes.highlights.check.v1` and `.add.v1`; taking them back is `notes.import.undo.v1`).
// One note for each book or page. What came before is remembered for each by a short mark of every highlight, so the same file
// brought again adds only what is new, at the end of the note that is there, and one the person took out of it stays out. A note in
// Trash or gone is no longer here: its book starts again. Words the person wrote are never changed. Every write is one step in
// storage with the record that takes it back (bring/model.ts), as for any import.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, MAX_TEXT, agentsOnlyRead, fromPerson, isTrashed, newId, titleOf, type Note } from "../core";
import { CALL_BYTES, IMPORT_NOTES, LAST_KEY, MARK, TOOLS, callBytes, isTool, markOf, notesWord, realTime, type Grown, type ImportRecord, type Tool } from "../bring/model";
import type { BringStore } from "../bring/serve";
import { endBeforeList } from "../sources/list";
import { UNIT_MAX, unitLength, written, type Unit } from "./write";

export const CALL_WORKS = 100, CALL_UNITS = 2000;
/** Marks one check takes: about 1.4 MB of the 2 MB a call may be. */
export const CHECK_UNITS = 50_000;
/** Highlights remembered for one book: with their marks they stay well under the 1 MB of one stored value. */
export const SEEN_MOST = 20_000;

export interface WorkCheckInput { works: { key: string; marks: string[] }[]; expectedWorkspace?: string }
export interface WorkCheckOutput { works: { key: string; /** The note its highlights are in. */ note: { id: string; title: string }; here: string[] }[] }
export interface WorkAdd { key: string; /** What a new note begins with. */ lead: string; units: Unit[]; createdAt?: number; updatedAt?: number }
export interface WorksAddInput { works: WorkAdd[]; from: Tool; import?: string; expectedWorkspace?: string }
export interface WorksAddOutput { import: string; /** Highlights added, and left out as they are here. */ added: number; here: number; /** Notes made, and notes that got more. */ made: number; grown: number }

interface Remembered { v: 1; note: string; seen: string[] }
const keyOf = (work: string): string => `bring:read:${work}`;
const remembered = (v: unknown): Remembered | null => {
  const r = v as Partial<Remembered> | null | undefined;
  return r && typeof r === "object" && r.v === 1 && typeof r.note === "string" && Array.isArray(r.seen) ? { v: 1, note: r.note, seen: r.seen.filter((m): m is string => typeof m === "string") } : null;
};
const live = (v: unknown): v is Note => { const n = v as Note | null | undefined; return !!n && typeof n === "object" && typeof n.text === "string" && !isTrashed(n); };
const isMark = (v: unknown): v is string => typeof v === "string" && MARK.test(v);
/** The asker's to put right, which is said as such: never a fault of Notes. */
const wrong = (words: string): Error => Object.assign(new Error(words), { code: "invalid_input" });
function sameWorkspace(asked: string | undefined, ctx: WorkerCtx): void {
  if (asked !== undefined && asked !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
}

export async function checkWorks(input: WorkCheckInput | undefined, ctx: WorkerCtx, store: BringStore): Promise<WorkCheckOutput> {
  sameWorkspace(input?.expectedWorkspace, ctx);
  const works = input?.works;
  if (!Array.isArray(works) || !works.every((w) => isMark(w?.key) && Array.isArray(w.marks) && w.marks.every(isMark)) || works.reduce((n, w) => n + 1 + w.marks.length, 0) > CHECK_UNITS) throw wrong(`"works" must be a list of books with their marks, at most ${CHECK_UNITS} together`);
  const known = await store.read(works.map((w) => keyOf(w.key))), had = works.flatMap((w) => { const r = remembered(known.get(keyOf(w.key))); return r ? [{ w, r }] : []; });
  const notes = await store.read([...new Set(had.map(({ r }) => KEY_PREFIX + r.note))]);
  return { works: had.flatMap(({ w, r }) => {
    const note = notes.get(KEY_PREFIX + r.note), seen = new Set(r.seen);
    return live(note) ? [{ key: w.key, note: { id: note.id, title: titleOf(note.text) }, here: w.marks.filter((m) => seen.has(m)) }] : [];
  }) };
}

function workFrom(raw: unknown): WorkAdd {
  const w = (raw && typeof raw === "object" ? raw : {}) as Partial<WorkAdd>, text = (v: unknown): v is string => typeof v === "string";
  if (!isMark(w.key) || !text(w.lead) || !w.lead.trim() || w.lead.length > 2000 || !Array.isArray(w.units) || !w.units.length) throw wrong('each of "works" needs its "key", "lead" and "units"');
  const units = w.units.map((u): Unit => {
    if (!isMark(u?.mark) || !text(u.quote) || !text(u.cite) || !text(u.note) || !(u.quote.trim() || u.note.trim())) throw wrong("a highlight needs its mark and its words");
    if (unitLength(u) > UNIT_MAX) throw wrong("A highlight is too long for a note.");
    return { mark: u.mark, quote: u.quote, cite: u.cite, note: u.note };
  });
  return { key: w.key, lead: w.lead.trim(), units, createdAt: w.createdAt, updatedAt: w.updatedAt };
}

/** Where words were put into a text, when that is all that happened to it. */
export function insertedAt(before: string, after: string): { at: number; length: number } | null {
  const length = after.length - before.length;
  let at = 0;
  while (at < before.length && before[at] === after[at]) at++;
  return length > 0 && before.slice(at) === after.slice(at + length) ? { at, length } : null;
}
/** A grown note's text without what the import put in, or null when it no longer reads so. */
export function without(text: string, g: Grown): string | null {
  const was = text.slice(0, g.at) + text.slice(g.at + g.length);
  return markOf(was) === g.mark ? was : null;
}

const ATTEMPTS = 4;
/** One step in storage takes 4 MB, and a note that grows is in it twice. */
const STEP_BYTES = 2_400_000;
export async function addWorks(input: WorksAddInput, ctx: WorkerCtx, store: BringStore, recordOf: (v: unknown) => ImportRecord | null): Promise<WorksAddOutput> {
  sameWorkspace(input?.expectedWorkspace, ctx);
  const raw: unknown = input?.works;
  if (!Array.isArray(raw) || !raw.length || raw.length > CALL_WORKS) throw wrong(`"works" must be a list of 1 to ${CALL_WORKS} books or pages`);
  if (!isTool(input.from)) throw wrong(`"from" must be one of: ${Object.keys(TOOLS).join(", ")}`);
  if (input.import !== undefined && !/^i_[a-z0-9]{1,40}$/.test(String(input.import))) throw wrong('"import" must be the id the first call answered');
  const works = raw.map(workFrom);
  if (works.reduce((n, w) => n + w.units.length, 0) > CALL_UNITS) throw wrong(`One call adds at most ${CALL_UNITS} highlights`);
  if (new Set(works.map((w) => w.key)).size < works.length) throw wrong("A book is there twice.");
  const out: WorksAddOutput = { import: input.import ?? `i_${newId(Date.now()).slice(2)}`, added: 0, here: 0, made: 0, grown: 0 };
  for (let from = 0, begun = input.import !== undefined; from < works.length; ) {
    const step = await addSome(works.slice(from), input.from, out.import, begun, ctx, store, recordOf);
    from += step.took;
    begun ||= step.added > 0;
    for (const k of ["added", "here", "made", "grown"] as const) out[k] += step[k];
  }
  if (out.added) { ctx.log("highlights added", out.added, "from", input.from); await store.publish(); }
  return out;
}

/** As many of these books as one step can hold. `begun`: the import has a record already, which must be this one's. */
async function addSome(works: readonly WorkAdd[], from: Tool, id: string, begun: boolean, ctx: WorkerCtx, store: BringStore, recordOf: (v: unknown) => ImportRecord | null): Promise<Omit<WorksAddOutput, "import"> & { took: number }> {
  const now = Date.now();
  for (let attempt = 1; ; attempt++) {
    const read = await store.read([LAST_KEY, ...works.map((w) => keyOf(w.key))]);
    const stored = read.get(LAST_KEY), before = recordOf(stored);
    if (begun && before?.id !== id) throw Object.assign(new Error("Another import began, so this one stopped. What it added stays."), { code: "conflict" });
    const record: ImportRecord = begun && before ? { ...before, notes: before.notes.map((n) => [...n]) } : { id, from, at: now, notes: [] };
    const grown = new Map((record.grown ?? []).map((g) => [g.id, g])), done = new Map((record.works ?? []).map((w) => [w.key, { ...w, ids: [...w.ids] }]));
    const notes = await store.read(works.flatMap((w) => { const r = remembered(read.get(keyOf(w.key))); return r ? [KEY_PREFIX + r.note] : []; }));
    const checks: Record<string, { present: boolean; value?: unknown }> = {}, entries: Record<string, unknown> = {};
    const put = (key: string, was: unknown, value: unknown): void => { checks[key] = was == null ? { present: false } : { present: true, value: was }; entries[key] = value; };
    let added = 0, here = 0, made = 0, more = 0, took = 0, bytes = 0;
    for (const [i, w] of works.entries()) {
      if (bytes > STEP_BYTES) break;
      took++;
      const key = keyOf(w.key), known = remembered(read.get(key)), found = known ? notes.get(KEY_PREFIX + known.note) : undefined, cur = live(found) ? found : undefined;
      const seen = new Set(cur && known ? known.seen : []), had = seen.size, fresh = w.units.filter((u) => !seen.has(u.mark) && !!seen.add(u.mark));
      here += w.units.length - fresh.length;
      if (!fresh.length) continue;
      if (seen.size > SEEN_MOST) throw wrong(`One book can have at most ${SEEN_MOST.toLocaleString("en")} highlights.`);
      if (cur && agentsOnlyRead(cur) && !fromPerson(ctx.actor)) throw Object.assign(new Error("Only the person can add to that note."), { code: "forbidden" });
      const ids: string[] = [], lead = `${w.lead}\n\n`, pieces = written(fresh, cur ? MAX_TEXT - cur.text.length - 4 : MAX_TEXT - lead.length - 20, MAX_TEXT - lead.length - 20);
      const times = { updatedAt: realTime(w.updatedAt, now) ?? now };
      for (const [n, piece] of pieces.entries()) {
        if (!n && cur) {
          if (!piece) continue;
          const at = endBeforeList(cur.text), head = cur.text.slice(0, at), tail = cur.text.slice(at);
          const gap = !head.trim() || head.endsWith("\n\n") ? "" : head.endsWith("\n") ? "\n" : "\n\n";
          const text = `${head}${gap}${piece}${tail && !tail.startsWith("\n") ? "\n\n" : ""}${tail}`, next: Note = { ...cur, text, updatedAt: Math.max(now, cur.updatedAt + 1) };
          put(KEY_PREFIX + cur.id, cur, next);
          bytes += callBytes(cur.text) + callBytes(text);
          ids.push(cur.id);
          const mine = record.notes.find(([x]) => x === cur.id), g = grown.get(cur.id);
          // Made by this import a call ago: it is still only its own.
          if (mine) { mine[1] = next.updatedAt; continue; }
          const own = g ? without(cur.text, g) : cur.text, where = own === null ? null : insertedAt(own, text);
          if (own !== null && where) grown.set(cur.id, { id: cur.id, updatedAt: next.updatedAt, was: g?.was ?? cur.updatedAt, ...where, mark: markOf(own) });
          if (!g) more++;
          continue;
        }
        const nid = `${newId(now + i)}${i.toString(36)}${n.toString(36)}`, part = cur || n ? w.lead.replace(/^[^\n]*/, (t) => `${t}, more`) : w.lead;
        const updatedAt = times.updatedAt, note: Note = { id: nid, text: `${part}\n\n${piece}`, pinned: false, createdAt: Math.min(realTime(w.createdAt, now) ?? updatedAt, updatedAt), updatedAt };
        if (record.notes.length >= IMPORT_NOTES) throw wrong(`One import adds at most ${IMPORT_NOTES} notes. Import the rest in another go.`);
        put(KEY_PREFIX + nid, null, note);
        bytes += callBytes(note.text);
        record.notes.push([nid, updatedAt]);
        ids.push(nid);
        made++;
      }
      added += fresh.length;
      const was = done.get(w.key);
      done.set(w.key, { key: w.key, had: was?.had ?? had, was: was?.was ?? (cur?.id ?? ""), ids: [...new Set([...(was?.ids ?? []), ...ids])] });
      put(key, read.get(key), { v: 1, note: ids.at(-1) ?? known?.note ?? "", seen: [...seen] } satisfies Remembered);
    }
    if (!added) return { added, here, made, grown: more, took };
    put(LAST_KEY, stored, { ...record, ...(grown.size ? { grown: [...grown.values()] } : {}), works: [...done.values()] } satisfies ImportRecord);
    const { swapped } = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: ctx.context.workspace, checks, entries });
    if (swapped === true) return { added, here, made, grown: more, took };
    if (attempt === ATTEMPTS) throw Object.assign(new Error("Notes changed while they were being added. Try again."), { code: "conflict" });
  }
}

/** The books in the pieces they are sent in: a long one goes over several calls, each adding to its note. */
export function worksInCalls(works: readonly WorkAdd[]): WorkAdd[][] {
  const out: WorkAdd[][] = [];
  let piece: WorkAdd[] = [], bytes = 0, units = 0;
  const flush = (): void => { if (piece.length) out.push(piece); piece = []; bytes = 0; units = 0; };
  for (const w of works) {
    let part: WorkAdd = { ...w, units: [] };
    const begin = (): void => { if (piece.length >= CALL_WORKS) flush(); part = { ...w, units: [] }; piece.push(part); bytes += callBytes(w.lead) + 100; };
    begin();
    for (const u of w.units) {
      const size = callBytes(u.quote) + callBytes(u.cite) + callBytes(u.note);
      if (part.units.length && (bytes + size > CALL_BYTES || units >= CALL_UNITS)) { flush(); begin(); }
      part.units.push(u); bytes += size; units++;
    }
  }
  flush();
  return out.map((c) => c.filter((w) => w.units.length)).filter((c) => c.length);
}

const TAKE = 32;
/** The other half of `notes.import.undo.v1`, once the notes the import made are in Trash: what it put into other notes comes out, and its books forget it. */
export async function takeBackWorks(record: ImportRecord, ctx: WorkerCtx, store: BringStore): Promise<{ restored: number; stayed: number }> {
  let restored = 0, stayed = 0;
  const free = new Set<string>(), person = fromPerson(ctx.actor);
  for (const g of record.grown ?? []) for (let attempt = 1; ; attempt++) {
    const key = KEY_PREFIX + g.id, cur = (await store.read([key])).get(key);
    if (!live(cur)) { free.add(g.id); break; }
    const was = cur.updatedAt === g.updatedAt && (person || !agentsOnlyRead(cur)) ? without(cur.text, g) : null;
    if (was === null) { stayed++; break; }
    const { swapped } = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: ctx.context.workspace, checks: { [key]: { present: true, value: cur } }, entries: { [key]: { ...cur, text: was, updatedAt: g.was } } });
    if (swapped === true) { restored++; free.add(g.id); break; }
    if (attempt >= ATTEMPTS) throw Object.assign(new Error("Notes changed while they were being taken back. Try again."), { code: "conflict" });
  }
  const works = record.works ?? [];
  for (let i = 0; i < works.length; i += TAKE) {
    const some = works.slice(i, i + TAKE), read = await store.read([...some.map((w) => keyOf(w.key)), ...some.flatMap((w) => w.ids.map((n) => KEY_PREFIX + n))]);
    for (const w of some) {
      const key = keyOf(w.key), raw = read.get(key), r = remembered(raw);
      // A note that stayed still has its highlights, so they are still known.
      if (!r || !w.ids.every((n) => free.has(n) || !live(read.get(KEY_PREFIX + n)))) continue;
      const checks = { [key]: { present: true, value: raw } };
      await ctx.cap("storage.kv", "compareExchangeMany", { expectedWorkspace: ctx.context.workspace, checks, ...(w.had && w.was ? { entries: { [key]: { v: 1, note: w.was, seen: r.seen.slice(0, w.had) } } } : { deleteKeys: [key] }) });
    }
  }
  return { restored, stayed };
}
export const restoredWords = (n: number): string => (n ? ` ${n === 1 ? "1 note is" : `${notesWord(n)} are`} as before.` : "");
