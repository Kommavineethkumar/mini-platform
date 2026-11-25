// Headless actions: the library (what you are reading and where you stopped), preferences and the "Continue reading" widget.
// Parsing PDFs is deliberately NOT here: the host's worker runtime is QuickJS with a 64 MB heap per call, and pdf.js belongs in
// the view. The agent-facing text/outline/search actions are `handler: "ui"` actions answered by the Reader view.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { cleanPrefs, cleanRotation, DEFAULT_PREFS, DOC_PREFIX, MAX_RECENT, PREFS_KEY, RECENT_KEY, type DocRecord, type Prefs, type Rotation } from "./core";
import { basename, requirePdfPath } from "./policy";

export type ReaderActions = {
  "reader.library.list.v1": { input: { limit?: number } | undefined; output: { documents: DocRecord[] } };
  "reader.progress.save.v1": { input: { path: string; title?: string; page: number; pages: number; rotation?: Rotation }; output: { saved: DocRecord } };
  "reader.forget.v1": { input: { path: string }; output: { forgotten: boolean } };
  "reader.prefs.get.v1": { input: undefined; output: { prefs: Prefs } };
  "reader.prefs.save.v1": { input: Partial<Prefs>; output: { prefs: Prefs } };
  "reader.widget.continue.v1": { input: { limit?: number } | undefined; output: { kind: string; title: string; subtitle?: string; updatedAt: number; private?: boolean; glance?: { text: string; icon: string }; items?: unknown[]; empty?: { text: string } } };
};

const kv = {
  get: async <T>(ctx: WorkerCtx, key: string): Promise<T | null> => (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null,
  set: (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }),
  remove: (ctx: WorkerCtx, key: string) => ctx.cap("storage.kv", "delete", { key }),
};

/** Keys are derived from the path so they stay short and safe whatever the file name holds. */
export function docKey(path: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < path.length; i++) { const c = path.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return DOC_PREFIX + (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

const limit = (v: unknown, fallback: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(1, Math.floor(v))) : fallback);
const progressOf = (page: number, pages: number) => (pages > 1 ? Math.round(((page - 1) / (pages - 1)) * 1000) / 1000 : page >= 1 ? 1 : 0);

async function library(ctx: WorkerCtx): Promise<DocRecord[]> {
  const paths = (await kv.get<string[]>(ctx, RECENT_KEY)) ?? [];
  const records = await Promise.all(paths.map((p) => kv.get<DocRecord>(ctx, docKey(p))));
  return records.filter((r): r is DocRecord => !!r && typeof r.path === "string");
}

export default defineWorker<ReaderActions>({
  async "reader.library.list.v1"(input, ctx) {
    return { documents: (await library(ctx)).slice(0, limit(input?.limit, 20, MAX_RECENT)) };
  },

  async "reader.progress.save.v1"(input, ctx) {
    const path = requirePdfPath(input?.path);
    const pages = Math.max(1, Math.floor(Number(input.pages)) || 1);
    const page = Math.min(pages, Math.max(1, Math.floor(Number(input.page)) || 1));
    const previous = await kv.get<DocRecord>(ctx, docKey(path));
    const title = (typeof input.title === "string" && input.title.trim() ? input.title.trim() : previous?.title || basename(path)).slice(0, 160);
    // A save that does not carry a rotation (every page turn) leaves the stored one as it is.
    const rotation = input.rotation === undefined ? previous?.rotation : cleanRotation(input.rotation);
    const saved: DocRecord = { path, title, page, pages, progress: progressOf(page, pages), updatedAt: Date.now(), ...(rotation === undefined ? {} : { rotation }) };
    await kv.set(ctx, docKey(path), saved);
    const recent = (await kv.get<string[]>(ctx, RECENT_KEY)) ?? [];
    const next = [path, ...recent.filter((p) => p !== path)];
    for (const dropped of next.slice(MAX_RECENT)) await kv.remove(ctx, docKey(dropped));
    await kv.set(ctx, RECENT_KEY, next.slice(0, MAX_RECENT));
    return { saved };
  },

  async "reader.forget.v1"(input, ctx) {
    const path = requirePdfPath(input?.path);
    const recent = (await kv.get<string[]>(ctx, RECENT_KEY)) ?? [];
    const had = recent.includes(path);
    await kv.set(ctx, RECENT_KEY, recent.filter((p) => p !== path));
    await kv.remove(ctx, docKey(path));
    return { forgotten: had };
  },

  async "reader.prefs.get.v1"(_input, ctx) {
    return { prefs: cleanPrefs(await kv.get<unknown>(ctx, PREFS_KEY)) };
  },

  async "reader.prefs.save.v1"(input, ctx) {
    const current = cleanPrefs(await kv.get<unknown>(ctx, PREFS_KEY), DEFAULT_PREFS);
    const prefs = cleanPrefs(input, current);
    await kv.set(ctx, PREFS_KEY, prefs);
    return { prefs };
  },

  async "reader.widget.continue.v1"(input, ctx) {
    const docs = (await library(ctx)).slice(0, limit(input?.limit, 4, 12));
    if (!docs.length) return { kind: "empty", title: "Continue reading", updatedAt: Date.now(), glance: { text: "Reader", icon: "reader" }, empty: { text: "Open a PDF in Reader and it will wait here." } };
    // Privacy (app-kinds § 7.4): what you read is private. The file names and titles are marked, so a locked or shared screen shows bars
    // there; the page count and percentage are not sensitive and stay as the widget's subtitle and its glance ("Reading · 42%").
    const reading = `Reading · ${Math.round(docs[0]!.progress * 100)}%`;
    return {
      kind: "list", title: "Continue reading", subtitle: reading, updatedAt: Date.now(), private: false, glance: { text: reading, icon: "reader" },
      items: docs.map((d) => ({ id: d.path, title: d.title, subtitle: `Page ${d.page} of ${d.pages} · ${Math.round(d.progress * 100)}%`, icon: "reader", time: d.updatedAt, private: true, open: { app: "dev.mini.reader", view: "main", params: { path: d.path, page: d.page } } })),
    };
  },
});
