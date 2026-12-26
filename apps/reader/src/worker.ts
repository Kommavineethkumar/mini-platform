// Headless actions: the library (what you are reading and where you stopped), preferences and the "Continue reading" widget.
// Parsing PDFs is deliberately NOT here: the host's worker runtime is QuickJS with a 64 MB heap per call, and pdf.js belongs in
// the view. The agent-facing text/outline/search actions are `handler: "ui"` actions answered by the Reader view.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { cleanPrefs, cleanRotation, DEFAULT_PREFS, docKey, MAX_RECENT, PREFS_KEY, RECENT_KEY, type DocRecord, type Prefs, type Rotation, KEPT_KEY, MAX_KEPT } from "./core";
import { basename, hostPath, requirePdfPath } from "./policy";
import { continueWidget, type ContinueWidget } from "./continueWidget";
import { readingScreen } from "./launcherScreen";
import { findScreen, type FindDeps } from "./findall/launcherFind";
import { passagesForNotes, type PassagesInput, type PdfPassages } from "./findall/forNotes";
import type { LauncherAnswer } from "@mini/types";
import { dateItems, datesKey, DONE_ACTION, isDateId, keepsDates, patched, readDates, todayDay, writeDatesOver } from "./dates/model";
import { detailsAt } from "./cite/kept";
import { EMPTY_LIST, keptAbout, keptItem, keptList, listsLibrary, readsLibrary, recordRow } from "./kept";
import { EXCERPT_SOURCE, excerptsOn } from "./keptExcerpts";
import { loadStudies, pathOfKey, studyFrom, type PdfExcerpts } from "./study/library";
import { studyKey } from "./study/model";
import { parseKeptItemInput, parseKeptSubject, type KeptAbout, type KeptAboutInput, type KeptDetail, type KeptItemInput, type KeptList, type KeptListInput } from "@mini/sdk/kept";
import type { CiteDetails } from "@mini/sdk/cite";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import { homeKey } from "./home/home";
import { pdfPageLinks } from "./pageLinks";
import { isPageLinksActor, type PageLinks } from "@mini/sdk/page-links";
import { datesInRange, datesRefused, mayReadDates, parseDatesInput, type DatesInput, type DatesList } from "@mini/sdk/dates";

export type ReaderActions = {
  "reader.library.list.v1": { input: { limit?: number } | undefined; output: { documents: DocRecord[] } };
  "reader.progress.save.v1": { input: { path: string; title?: string; page: number; pages: number; rotation?: Rotation; back?: { index: number; updatedAt: number } }; output: { saved: DocRecord } };
  "reader.forget.v1": { input: { path: string }; output: { forgotten: boolean } };
  "reader.prefs.get.v1": { input: undefined; output: { prefs: Prefs } };
  "reader.prefs.save.v1": { input: Partial<Prefs>; output: { prefs: Prefs } };
  "reader.widget.continue.v1": { input: { limit?: number } | undefined; output: ContinueWidget };
  "reader.launcher.continue.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "reader.launcher.find.v1": { input: { query?: string; cursor?: string } | undefined; output: LauncherAnswer };
  "reader.kept.list.v1": { input: KeptListInput | undefined; output: KeptList };
  "reader.kept.about.v1": { input: KeptAboutInput | undefined; output: KeptAbout };
  "reader.kept.item.v1": { input: KeptItemInput | undefined; output: KeptDetail };
  "reader.cite.details.v1": { input: { paths: string[] }; output: { documents: { path: string; details: CiteDetails }[] } };
  "reader.passages.find.v1": { input: PassagesInput; output: PdfPassages };
  "reader.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "reader.page.links.v1": { input: Record<string, never> | undefined; output: PageLinks };
  "reader.dates.list.v1": { input: DatesInput; output: DatesList };
  "reader.dates.done.v1": { input: { id: string; done?: boolean }; output: { done: boolean; undo: { action: string; input: { id: string; done: boolean } } } };
};

const kv = {
  get: async <T>(ctx: WorkerCtx, key: string): Promise<T | null> => (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null,
  getMany: async <T>(ctx: WorkerCtx, keys: string[]): Promise<(T | null)[]> => {
    if (!keys.length) return [];
    try {
      const res = await ctx.cap<{ values?: Record<string, T | null> | (T | null)[] }>("storage.kv", "getMany", { keys });
      const vals = res?.values;
      if (Array.isArray(vals)) return vals.map((v) => v ?? null);
      if (vals && typeof vals === "object") return keys.map((k) => (k in vals ? (vals[k] ?? null) : null));
    } catch {
      // Fallback when host or test mock does not implement batch getMany.
    }
    return Promise.all(keys.map((k) => kv.get<T>(ctx, k)));
  },
  set: (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }),
  remove: (ctx: WorkerCtx, key: string) => ctx.cap("storage.kv", "delete", { key }),
};

/** What one key held when it was read, as the host's swap takes it: a stored null is present, a missing key is not. */
type Held = { present: false } | { present: true; value: unknown };
/** What a change writes and answers, decided from the values its keys held (null for a missing key). */
type Change<R> = { entries: Record<string, unknown>; deleteKeys: string[]; result: R };

/** How often a change is read again and retried after another writer got in first. Every refusal means some other change landed. */
export const SWAP_ATTEMPTS = 16;

/**
 * True only for the host's own "no such operation" answer naming exactly `op`: the Rust host (`storage.kv has no operation `op``,
 * and `… op.` while an app migrates) and the dev host (`Unknown capability op storage.kv/op …`). A host refuses an unknown name
 * before it touches storage, so this is the one failure after which writing another way is known to be safe.
 */
const lacksOp = (e: unknown, op: string): boolean => {
  if (!(e instanceof Error)) return false;
  const dev = `Unknown capability op storage.kv/${op}`;
  return e.message === `storage.kv has no operation \`${op}\`` || e.message === `storage.kv has no operation ${op}.` || e.message === dev || e.message.startsWith(`${dev} `);
};

/**
 * Changes storage as one step. In the library the list and the records are separate keys, and two windows (or a window and an agent) save and
 * forget at the same time, so a change is: read `keys`, let `plan` decide every write from what they held, and hand the host all of
 * it in one `compareExchangeMany`, which writes only while each key still holds exactly what was read. Refused, it is read and
 * planned again. Evicted records are deleted in that same transaction: deleting them afterwards could remove a record another save
 * had just put back.
 *
 * A host from before `compareExchangeMany` (or before `getMany`) refuses the name before writing anything, and only then are the
 * writes sent separately, as they always were. That keeps Reader working on an old host at the old price: there, two changes that
 * overlap can still drop a document from the list or leave a record without its entry. No other failure falls back. A storage or
 * permission error, and an answer that does not say whether it swapped, are thrown, because the change may have landed and writing
 * it again piecemeal could undo someone else's.
 */
async function change<R>(ctx: WorkerCtx, keys: string[], plan: (values: unknown[]) => Change<R>, subject: "library" | "preferences" | "dates" = "library"): Promise<R> {
  const separately = async (): Promise<R> => {
    const { entries, deleteKeys, result } = plan(await Promise.all(keys.map((k) => kv.get<unknown>(ctx, k))));
    await Promise.all([...Object.entries(entries).map(([k, v]) => kv.set(ctx, k, v)), ...deleteKeys.map((k) => kv.remove(ctx, k))]);
    return result;
  };
  for (let attempt = 0; attempt < SWAP_ATTEMPTS; attempt++) {
    // `get` answers null for a missing key and for a stored null alike; `getMany` leaves a missing key out.
    let values: unknown;
    try {
      values = (await ctx.cap<{ values?: unknown }>("storage.kv", "getMany", { keys }))?.values;
    } catch (e) {
      if (lacksOp(e, "getMany")) return separately();
      throw e;
    }
    if (!values || typeof values !== "object" || Array.isArray(values)) throw Object.assign(new Error("storage.kv getMany answered without `values` by key. Nothing was written."), { code: "internal" });
    const read = values as Record<string, unknown>;
    const held = keys.map((k): Held => (Object.hasOwn(read, k) ? { present: true, value: read[k] } : { present: false }));
    const { entries, deleteKeys, result } = plan(held.map((h) => (h.present ? h.value : null)));
    let answer: { swapped?: unknown } | null | undefined;
    try {
      answer = await ctx.cap<{ swapped?: unknown } | null>("storage.kv", "compareExchangeMany", {
        expectedWorkspace: ctx.context.workspace,
        checks: Object.fromEntries(keys.map((k, i) => [k, held[i]])),
        entries,
        ...(deleteKeys.length ? { deleteKeys } : {}),
      });
    } catch (e) {
      if (lacksOp(e, "compareExchangeMany")) return separately();
      throw e;
    }
    if (typeof answer?.swapped !== "boolean") throw Object.assign(new Error(`storage.kv compareExchangeMany did not say whether it swapped: Reader's ${subject} may or may not have changed.`), { code: "internal" });
    if (answer.swapped) return result;
  }
  throw Object.assign(new Error(`Reader's ${subject} kept changing while this was being saved. Try again.`), { code: "conflict" });
}

/** The stored list as paths: anything that is not a list of strings (a damaged or foreign value) counts as empty. */
const pathsOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : []);

export { docKey };

const limit = (v: unknown, fallback: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(1, Math.floor(v))) : fallback);
const progressOf = (page: number, pages: number) => (pages > 1 ? Math.round(((page - 1) / (pages - 1)) * 1000) / 1000 : page >= 1 ? 1 : 0);

async function library(ctx: WorkerCtx, max?: number): Promise<DocRecord[]> {
  const allPaths = (await kv.get<string[]>(ctx, RECENT_KEY)) ?? [];
  const paths = max !== undefined ? allPaths.slice(0, max) : allPaths;
  if (!paths.length) return [];
  const records = await kv.getMany<DocRecord>(ctx, paths.map(docKey));
  return records.filter((r): r is DocRecord => !!r && typeof r.path === "string");
}

/** Every PDF with a record: the recent ones, then those of the person's projects (shelf/keep.ts). */
async function remembered(ctx: WorkerCtx): Promise<DocRecord[]> {
  const [recent, kept] = await kv.getMany<unknown>(ctx, [RECENT_KEY, KEPT_KEY]), keys = [...new Set([...pathsOf(recent), ...pathsOf(kept)])].map(docKey), out: DocRecord[] = [];
  // The host takes 500 keys at a time.
  for (let i = 0; i < keys.length; i += 500) for (const r of await kv.getMany<DocRecord>(ctx, keys.slice(i, i + 500))) if (r && typeof r.path === "string") out.push(r);
  return out;
}

/** The Reader's storage as study/library.ts reads it, from the worker. */
const studyStore = (ctx: WorkerCtx) => ({
  get: async <T>(key: string): Promise<T | undefined> => (await kv.get<T>(ctx, key)) ?? undefined,
  getPrefix: async <T>(prefix?: string, limit?: number): Promise<{ key: string; value: T }[]> => {
    const r = await ctx.cap<{ entries?: { key: string; value: T }[] } | null>("storage.kv", "getPrefix", { prefix, limit });
    return Array.isArray(r?.entries) ? r.entries : [];
  },
  list: async (prefix?: string): Promise<string[]> => (await ctx.cap<{ keys?: string[] } | null>("storage.kv", "list", { prefix }))?.keys ?? [],
});

/** The kept text of the workspace's PDFs (findall/saved.ts), or none of it for a caller that may not see it. */
const keptText = (ctx: WorkerCtx, allowed: boolean): FindDeps => ({
  workspace: ctx.context.workspace,
  kv: allowed ? studyStore(ctx) : { get: async () => undefined },
  stat: (path) => ctx.cap<{ size: number; mtime: number; exists?: boolean } | null>("host.fs", "stat", { path: hostPath(path) }).then((s) => (s && s.exists !== false ? s : null), () => null),
});

/** What the person excerpted from one PDF of the workspace. */
async function studyOf(ctx: WorkerCtx, path: string): Promise<PdfExcerpts | undefined> {
  const { workspace } = ctx.context, key = studyKey(workspace, path), at = pathOfKey(key, workspace);
  return at ? studyFrom(at, await kv.get<unknown>(ctx, key)) ?? undefined : undefined;
}

/** PDFs one question may name. */
const MAX_CITED = 100;

export default defineWorker<ReaderActions>({
  /** The Reader's own recents: for the Reader, the person and Mini; anyone else hears an empty library (kept.ts `listsLibrary`). */
  async "reader.library.list.v1"(input, ctx) {
    if (!listsLibrary(ctx.actor as never, ctx.task)) return { documents: [] };
    const max = limit(input?.limit, 20, MAX_RECENT);
    return { documents: await library(ctx, max) };
  },

  async "reader.progress.save.v1"(input, ctx) {
    const path = requirePdfPath(input?.path);
    const pages = Math.max(1, Math.floor(Number(input.pages)) || 1);
    const page = Math.min(pages, Math.max(1, Math.floor(Number(input.page)) || 1));
    const key = docKey(path);
    // The record is read and guarded with the list: the title and the rotation a save keeps come from it, so a save planned on a
    // record another save has since replaced must be planned again.
    return change(ctx, [key, RECENT_KEY, KEPT_KEY], ([stored, recentRaw, keptRaw]) => {
      const previous = stored as DocRecord | null;
      // Undo of a forget: the line goes back where it was. Opened again since, the newer place stays.
      const back = Number.isSafeInteger(input.back?.index) && Number.isFinite(input.back?.updatedAt) ? input.back : undefined;
      if (back && previous && pathsOf(recentRaw).includes(path)) return { entries: { [key]: previous }, deleteKeys: [], result: { saved: previous } };
      const title = (typeof input.title === "string" && input.title.trim() ? input.title.trim() : previous?.title || basename(path)).slice(0, 160);
      // A save that does not carry a rotation (every page turn) leaves the stored one as it is.
      const rotation = input.rotation === undefined ? previous?.rotation : cleanRotation(input.rotation);
      const saved: DocRecord = { path, title, page, pages, progress: progressOf(page, pages), updatedAt: Math.min(Date.now(), back?.updatedAt ?? Number.POSITIVE_INFINITY), ...(rotation === undefined ? {} : { rotation }) };
      const next = [...new Set(pathsOf(recentRaw).filter((p) => p !== path))];
      next.splice(Math.max(0, back?.index ?? 0), 0, path);
      const recent = next.slice(0, MAX_RECENT);
      // A PDF of a project keeps its record without being a recent one (shelf/keep.ts). Past the most that are kept, the oldest go here.
      const listed = pathsOf(keptRaw), kept = listed.slice(0, MAX_KEPT), stays = new Set([path, ...recent, ...kept]);
      const dropped = [...next.slice(MAX_RECENT), ...listed.slice(MAX_KEPT)].filter((p) => !stays.has(p)).map(docKey);
      return { entries: { [key]: saved, [RECENT_KEY]: recent, ...(listed.length > MAX_KEPT ? { [KEPT_KEY]: kept } : {}) }, deleteKeys: [...new Set(dropped)], result: { saved } };
    });
  },

  async "reader.forget.v1"(input, ctx) {
    const path = requirePdfPath(input?.path);
    // Guarding the list is enough: forgetting reads nothing from the record, and a save that brings the document back changes the list.
    // The page goes even for a PDF on a project's shelf: a removal is the person's word, and Undo brings it back.
    return change(ctx, [RECENT_KEY, KEPT_KEY], ([recentRaw, keptRaw]) => {
      const recent = pathsOf(recentRaw), kept = pathsOf(keptRaw), was = kept.includes(path);
      return { entries: { [RECENT_KEY]: recent.filter((p) => p !== path), ...(was ? { [KEPT_KEY]: kept.filter((p) => p !== path) } : {}) }, deleteKeys: [docKey(path)], result: { forgotten: recent.includes(path) || was } };
    });
  },

  async "reader.prefs.get.v1"(_input, ctx) {
    return { prefs: cleanPrefs(await kv.get<unknown>(ctx, PREFS_KEY)) };
  },

  async "reader.prefs.save.v1"(input, ctx) {
    return change(ctx, [PREFS_KEY], ([stored]) => {
      const prefs = cleanPrefs(input, cleanPrefs(stored, DEFAULT_PREFS));
      return { entries: { [PREFS_KEY]: prefs }, deleteKeys: [], result: { prefs } };
    }, "preferences");
  },

  /** "Continue reading a PDF" in Mini's launcher: the same recents, for the same callers. */
  async "reader.launcher.continue.v1"(_input, ctx) {
    return readingScreen(listsLibrary(ctx.actor as never, ctx.task) ? await library(ctx, MAX_RECENT) : []);
  },

  /** "Find words in your PDFs" in the launcher: from the text kept when the person searched on the start screen, for the same callers. */
  async "reader.launcher.find.v1"(input, ctx) {
    return findScreen(input, keptText(ctx, listsLibrary(ctx.actor as never, ctx.task)));
  },

  /** `kept.items` v1 (kept.ts): the recent PDFs and, with Study on, the excerpts, for the Notes app acting for the person and nobody else. */
  async "reader.kept.list.v1"(input, ctx) {
    if (!readsLibrary(ctx.actor as never, ctx.task)) return EMPTY_LIST;
    return keptList(input ?? {}, await library(ctx, MAX_RECENT), docKey, excerptsOn(ctx.settings) ? await loadStudies(studyStore(ctx), ctx.context.workspace) : undefined);
  },

  /** `kept.items` v1 "about": a document is where the person stopped reading it; with Study on, what they excerpted from it; any other subject has nothing. */
  async "reader.kept.about.v1"(input, ctx) {
    const subject = parseKeptSubject((input as { subject?: unknown } | undefined)?.subject);
    if (!readsLibrary(ctx.actor as never, ctx.task) || subject?.kind !== "document") return keptAbout(input ?? {}, null, [], docKey);
    return keptAbout(input ?? {}, subject, await library(ctx, MAX_RECENT), docKey, excerptsOn(ctx.settings) ? await studyOf(ctx, subject.path) : undefined);
  },

  /** `kept.items` 1.1, one row in full: an excerpt's whole words. The same caller as the list, and nobody else. */
  async "reader.kept.item.v1"(input, ctx) {
    const asked = parseKeptItemInput(input);
    if (!asked || !readsLibrary(ctx.actor as never, ctx.task)) return { item: null };
    const excerpt = asked.source === EXCERPT_SOURCE.id;
    return keptItem(asked, excerpt ? [] : await library(ctx, MAX_RECENT), docKey, excerpt && excerptsOn(ctx.settings) ? await loadStudies(studyStore(ctx), ctx.context.workspace) : []);
  },
  /** What each PDF says of itself for a reference, or the person wrote (cite/), for the Notes app acting for the person and nobody else. */
  async "reader.cite.details.v1"(input, ctx) {
    const documents: { path: string; details: CiteDetails }[] = [];
    if (!readsLibrary(ctx.actor as never, ctx.task) || !Array.isArray(input?.paths)) return { documents };
    for (const path of new Set(input.paths.slice(0, MAX_CITED))) {
      try { if (requirePdfPath(path) !== path) continue; } catch { continue; }
      const details = await detailsAt((key) => kv.get(ctx, key), ctx.context.workspace, path);
      if (details) documents.push({ path, details });
    }
    return { documents };
  },

  /** Passages that share words with a sentence of a note (findall/forNotes.ts), for the Notes app acting for the person and nobody else. */
  async "reader.passages.find.v1"(input, ctx) {
    return passagesForNotes(input, keptText(ctx, readsLibrary(ctx.actor as never, ctx.task)));
  },

  /**
   * `linked.items` v1 (developer/linked-items.md): the PDFs with a kept page, by the key of their record. The title and the length, never
   * the folder. What somebody reads is told to them alone: an assistant hears of none, as in the library.
   */
  async "reader.linked.items.v1"(input, ctx) {
    const docs = whoAsksLinked(ctx.actor, ctx.task) === "person" ? await remembered(ctx) : [];
    return linkedItems(input, docs.flatMap((r) => {
      const row = recordRow(r, docKey);
      return row ? [{ key: mineKey(row.id), title: row.title, kind: "PDF", detail: r.pages === 1 ? "1 page" : `${r.pages} pages` }] : [];
    }));
  },

  /** `page.links` v1 (pageLinks.ts): the PDFs that came from a web page, for the Browser acting for the person and nobody else. */
  async "reader.page.links.v1"(_input, ctx) {
    if (!isPageLinksActor(ctx.actor, ctx.task)) return { items: [] };
    const home = await kv.get<unknown>(ctx, homeKey(ctx.context.workspace));
    return home ? pdfPageLinks(home, await library(ctx, MAX_RECENT), docKey) : { items: [] };
  },

  /** `dates.items` v1: the dates kept from PDFs (Labs, dates/), for Schedule and the person, and nobody else. Off, nothing is read. */
  async "reader.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input);
    if (!keepsDates(ctx.settings)) return { icon: "reader", dates: [] };
    return { icon: "reader", dates: datesInRange(dateItems(readDates(await kv.get<unknown>(ctx, datesKey(ctx.context.workspace))), todayDay(new Date())), range) };
  },

  /** One of them ticked off in Schedule, or back again. It stays circled in its PDF. For the same callers. */
  async "reader.dates.done.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const id = input?.id, done = input?.done !== false;
    const gone = () => Object.assign(new Error("Reader does not keep that date any more."), { code: "not_found" });
    if (!keepsDates(ctx.settings) || !isDateId(id)) throw gone();
    const key = datesKey(ctx.context.workspace);
    return change(ctx, [key], ([raw]) => {
      const was = readDates(raw), next = patched(was, id, { done });
      if (!was.items.some((d) => d.id === id)) throw gone();
      return { entries: next === was ? {} : { [key]: writeDatesOver(raw, next) }, deleteKeys: [], result: { done, undo: { action: DONE_ACTION, input: { id, done: !done } } } };
    }, "dates");
  },

  async "reader.widget.continue.v1"(input, ctx) {
    // All of the recents: what is finished must not push out something still being read.
    return continueWidget(await library(ctx, MAX_RECENT), limit(input?.limit, 4, 12));
  },
});
