// A CSV file that follows a table on a web page (docs/design/page-tables.md): the file is made, brought up to date and paused here; what
// goes into it is pageMerge.ts. The Browser reads the page and hands its table over after each look. It runs in Mini's worker with no
// view open, so whatever stands in the way is kept in words, and the page's table with it, until the person or the next look goes on.
import { openCsvOnly } from "@mini/tables/csv";
import { appendWords, cellOf, createTable, isUtf8, openElsewhere, type Why, waits } from "./append";
import { type Disk, isNoFolder, refusalOf, replaceFile } from "./disk";
import { MAX_DRAFT_BYTES, type Store } from "./keep";
import { basename } from "./policy";
import { follow, type Followed, holds, merge, namesApart, type PageRows, type Pause, type Said } from "./pageMerge";

export const PAGE_PREFIX = "tables:page:";
/** What the page said the last time, and its table that waits to go in: apart from the link, so that a list of links stays light. */
const ROWS_PREFIX = "tables:pagerows:", WAIT_PREFIX = "tables:pagewait:";
export const PAGE_LIMITS = { rows: 2000, columns: 60, file: 4 * 1024 * 1024 } as const;
/** How often one update starts again because the file was saved in between. */
const TRIES = 4;
/** A link that was stopped can come back by Undo until then. */
const STOPPED_KEPT_MS = 86_400_000;

export type LinkWhy = Why | Pause | "tooBig" | "stopped" | "none";
/** Why the file is not up to date. `wait`: it goes on by itself. `anyway`: the person can say that the page is right as it is now. */
export interface Held { why: LinkWhy; words: string; wait: boolean; anyway?: true; /** "2026-12-24 16:58", as the marks in the file. */ since: string }
/** A link as it is listed: what the line over the table says. */
export interface PageLink {
  v: 1; id: string; path: string;
  /** The page: its address and what it is called, and the table's own name. The page's words. */
  url: string; title: string; name: string;
  /** The columns that say which row is which. */
  key: string[];
  /** When the page was last looked at with success, when the file last changed, and what changed then. */
  at: string; changedAt?: string; said?: Said;
  /** What the file calls the column that says so. */
  mark?: string;
  /** Rows of the page. */
  rows: number;
  /** New columns of the page that are not in the file. */
  fresh?: string[];
  held?: Held;
  stopped?: number;
}
export type Updated = { path: string; at: string; changed: number; added: number; gone: number; back: number; kept: number } | (Held & { path: string });

const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, ID = /^[\w-]{4,60}$/;
const wrong = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
export const linkId = (v: unknown): string => { if (typeof v !== "string" || !ID.test(v)) throw wrong('"id" must be the name of a link'); return v; };
/** "2026-12-24 16:58", in the time zone of the one who looked at the page. */
export const stampOf = (v: unknown): string => { if (typeof v !== "string" || !STAMP.test(v)) throw wrong('"when" must be like 2026-12-24 16:58'); return v; };

/** The table that was handed over, checked: every cell one line of plain text that no spreadsheet would run. Throws in words for the one who wrote the call. */
export function readPage(v: unknown): PageRows {
  const t = (v ?? {}) as Record<string, unknown>, { columns, rows } = t;
  if (!Array.isArray(columns) || !columns.length || columns.length > PAGE_LIMITS.columns) throw wrong(`"table.columns" must be 1 to ${PAGE_LIMITS.columns} names`);
  if (!Array.isArray(rows) || rows.length > PAGE_LIMITS.rows || rows.some((r) => !Array.isArray(r) || r.length > columns.length)) throw wrong(`"table.rows" must be up to ${PAGE_LIMITS.rows} lists of cells, none longer than "columns"`);
  return {
    columns: namesApart(columns.map((c) => cellOf(c).slice(0, 200))), header: t.header !== false, ...(t.part === true ? { part: true as const } : {}),
    rows: (rows as unknown[][]).map((r) => columns.map((_, c) => cellOf(r[c]))).filter((r) => r.some(Boolean)),
  };
}

const read = <T extends { v: 1 }>(raw: unknown): T | null => ((raw as { v?: unknown } | null)?.v === 1 ? (raw as T) : null);
export const readLink = (raw: unknown): PageLink | null => { const l = read<PageLink>(raw); return l && typeof l.id === "string" && typeof l.path === "string" ? l : null; };
const linkOf = async (store: Store, id: string): Promise<PageLink | null> => readLink(await store.get(PAGE_PREFIX + id));
const save = (store: Store, l: PageLink): Promise<void> => store.set(PAGE_PREFIX + l.id, l);
const short = (v: unknown, n: number): string => cellOf(v).slice(0, n);
const bytesOf = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

export function linkWords(why: LinkWhy, path: string): string {
  const name = basename(path);
  switch (why) {
    case "format": return `${name} is not saved as plain “CSV UTF-8” any more, so Mini can't change single cells in it.`;
    case "tooBig": return `${name} has grown past 4 MB, more than Mini keeps up to date.`;
    case "stopped": return `${name} no longer follows the page.`;
    case "none": return "There is nothing of the page to go on with yet. Mini looks again at its next check.";
    default: return appendWords(why as Why, path).replace("New rows wait", "The page's changes wait");
  }
}

export interface StartAsk { id: string; url: string; title: string; name: string; when: string; page: PageRows; /** Which of the page's columns, by place. All when left out. */ take?: readonly number[] }
export type Startup = { path: string; key: string[] } | { path: ""; why: LinkWhy; words: string };
/** Makes the file with the page's table as it is, and begins to follow the page. */
export async function startLink(disk: Disk, store: Store, ask: StartAsk): Promise<Startup> {
  const { page } = ask, some = [...new Set(ask.take ?? [])].filter((c) => Number.isInteger(c) && c >= 0 && c < page.columns.length), take = some.length ? some : page.columns.map((_, c) => c), names = take.map((c) => page.columns[c]);
  if (!page.rows.length) return { path: "", why: "rows", words: "This table has no rows yet." };
  const made = await createTable(disk, ask.name || ask.title, names, page.rows.map((r) => take.map((c) => r[c])));
  if (!made.path) return "words" in made ? { path: "", why: made.why, words: made.words } : { path: "", why: "other", words: linkWords("other", ask.name) };
  const { path } = made, state = follow(page, take, names), key = state.key.map((k) => names[k]);
  await store.set(ROWS_PREFIX + ask.id, state);
  await save(store, { v: 1, id: ask.id, path, url: ask.url, title: short(ask.title, 200), name: short(ask.name, 200), key, at: ask.when, rows: page.rows.length });
  await sweep(store).catch(() => { /* the next one does it */ });
  return { path, key };
}

/** The state as it can be kept: the rows that are gone from the page longest go first when it is too much. */
function fitting(s: Followed): Followed {
  let next = s;
  while (next.gone && bytesOf(next) > MAX_DRAFT_BYTES) { const less = Math.floor(next.gone / 2); next = { ...next, rows: next.rows.slice(0, next.rows.length - next.gone + less), gone: less }; }
  return next;
}

/**
 * The page's table as it is now, into the file. Without `page` the one that waits is taken: after a pause the person said to go on
 * (`anyway`), or after the file was saved. Never throws for what the person can repair: it is kept and answered in words.
 */
export async function updateLink(disk: Disk, store: Store, id: string, given: { page: PageRows; when: string } | null, o: { anyway?: boolean; unsaved: (path: string) => Promise<boolean>; now?: number }): Promise<Updated> {
  const link = await linkOf(store, id), kept = given ? null : ((await store.get(WAIT_PREFIX + id)) as { page: PageRows; when: string } | undefined);
  const now = given ?? kept ?? null, path = link?.path ?? "";
  const no = async (why: LinkWhy, words = linkWords(why, path), more: { anyway?: true } = {}): Promise<Updated> => {
    const wait = why === "none" || waits(why as Why), held: Held = { why, words, wait, ...more, since: link?.held?.why === why ? link.held.since : now?.when ?? link?.at ?? "" };
    if (link && !link.stopped && why !== "none") { if (given && bytesOf(given) <= MAX_DRAFT_BYTES) await store.set(WAIT_PREFIX + id, given).catch(() => { /* the next look brings it again */ }); await save(store, { ...link, held }); }
    return { path, ...held };
  };
  if (!link || link.stopped) return no("stopped");
  if (!now) return link.held ? { path, ...link.held } : no("none");
  try {
    const state = read<Followed>(await store.get(ROWS_PREFIX + id));
    if (!state) return no("stopped");
    for (let i = 1; ; i++) {
      const st = await disk.stat(path);
      if (!st.exists || (st.kind !== "file" && st.kind !== "symlink")) return no("gone");
      if (st.kind === "symlink") return no("link");
      if (st.readonly) return no("locked");
      if (st.size > PAGE_LIMITS.file) return no("tooBig");
      const was = (await disk.read(path, 0, PAGE_LIMITS.file)).bytes;
      if (was.length !== st.size) { if (i < TRIES) continue; return no("changed"); }
      // Many programs empty a file and then write it: somebody's save is under way, and what they write is to be kept.
      if (!was.length && i < TRIES) continue;
      if (was.includes(0) || !isUtf8(was)) return no("format");
      const mark = was[0] === 0xef && was[1] === 0xbb && was[2] === 0xbf ? 3 : 0, table = await openCsvOnly(was.subarray(mark), false), r = merge(await table.sheet(0), state, now.page, now.when, o.anyway);
      if (r.why !== undefined) return no(r.why, r.words, r.why === "file" || r.why === "key" ? {} : { anyway: true });
      if (r.changes) {
        // Only what would be written has to wait: a page that says nothing new disturbs nobody.
        if (await o.unsaved(path)) return no("unsaved");
        if (await openElsewhere(disk, path, o.now)) return no("open");
        const made = await table.save([r.changes]), next = new Uint8Array(mark + made.length);
        next.set(was.subarray(0, mark)); next.set(made, mark);
        const put = await replaceFile(disk, path, was, next);
        if (!put.ok) { if (put.why === "changed" && i < TRIES) continue; return no(put.why); }
      }
      // The file first: a crash before this only makes the same comparison again, and it finds the page's words there already.
      await store.set(ROWS_PREFIX + id, fitting(r.next));
      const { held: _h, fresh: had, ...rest } = link, { fresh, alike: _a, ...said } = r.said, news = fresh.length ? [...new Set([...(had ?? []), ...fresh])].slice(0, 10) : had;
      // Stopped by the person while this was written: it stays stopped.
      if ((await linkOf(store, id))?.stopped) return { path, why: "stopped", words: linkWords("stopped", path), wait: false, since: now.when };
      await save(store, { ...rest, at: now.when, rows: now.page.rows.length, mark: r.next.mark || undefined, ...(news?.length ? { fresh: news } : {}), ...(r.changes ? { changedAt: now.when, said: r.said } : {}) });
      await store.delete(WAIT_PREFIX + id).catch(() => {});
      return { path, at: now.when, ...said };
    }
  } catch (e) { return no(isNoFolder(e) ? "noFolder" : refusalOf(e)); }
}

/**
 * The person moved or renamed the file and says where it is. Only a file that holds this page's rows is taken, so a wrong press changes
 * nothing: then `path` is "" and `words` say why. Otherwise the page's table that waited goes in, as in any update.
 */
export async function moveLink(disk: Disk, store: Store, id: string, path: string, o: { unsaved: (path: string) => Promise<boolean>; now?: number }): Promise<Updated> {
  const link = await linkOf(store, id), name = basename(path), no = (why: LinkWhy, words = linkWords(why, path)): Updated => ({ path: "", why, words, wait: false, since: link?.at ?? "" });
  const state = link && !link.stopped ? read<Followed>(await store.get(ROWS_PREFIX + id)) : null;
  if (!link || !state) return updateLink(disk, store, id, null, o);
  if (!/\.(?:csv|tsv)$/i.test(path)) return no("format", `${name} is not a CSV file. Choose the one that followed the page.`);
  if ((await allLinks(store)).some((l) => l.id !== id && l.path === path && !l.stopped)) return no("exists", `${name} follows another table already. Choose another file.`);
  try {
    const st = await disk.stat(path);
    if (!st.exists || st.kind !== "file") return no(st.kind === "symlink" ? "link" : "gone");
    if (st.size > PAGE_LIMITS.file) return no("tooBig");
    const { bytes } = await disk.read(path, 0, PAGE_LIMITS.file);
    if (bytes.includes(0) || !isUtf8(bytes)) return no("format");
    if (!bytes.length || !holds(await (await openCsvOnly(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes, false)).sheet(0), state)) return no("file", `${name} does not hold the rows of this table. Choose the file that followed the page.`);
  } catch (e) { return no(isNoFolder(e) ? "noFolder" : refusalOf(e)); }
  const { held: _h, ...rest } = link;
  await save(store, { ...rest, path });
  const r = await updateLink(disk, store, id, null, o);
  return "why" in r && r.why === "none" ? { path, at: link.at, changed: 0, added: 0, gone: 0, back: 0, kept: 0 } : r;
}

/** The person stopped it: the file stays as it is, theirs. `back`: Undo. */
export async function stopLink(store: Store, id: string, back = false, now = Date.now()): Promise<boolean> {
  const link = await linkOf(store, id);
  if (!link || !!link.stopped !== back) return false;
  const { stopped: _s, ...rest } = link;
  await save(store, back ? rest : { ...rest, stopped: now });
  await store.delete(WAIT_PREFIX + id).catch(() => {});
  return true;
}
export const allLinks = async (store: Store): Promise<PageLink[]> => (await store.getPrefix(PAGE_PREFIX, 200)).map((r) => readLink(r.value)).filter((l): l is PageLink => !!l);
/** The link of a file, for the line over its table. */
export const linkOfFile = async (store: Store, path: string): Promise<PageLink | null> => (await allLinks(store)).find((l) => l.path === path && !l.stopped) ?? null;
/** What was kept for links that were stopped a while ago. */
async function sweep(store: Store, now = Date.now()): Promise<void> {
  for (const l of await allLinks(store)) if (l.stopped && now - l.stopped > STOPPED_KEPT_MS) for (const p of [ROWS_PREFIX, WAIT_PREFIX, PAGE_PREFIX]) await store.delete(p + l.id);
}
