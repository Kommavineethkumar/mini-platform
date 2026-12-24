// A stand-in for the host: the actions of core/types.ts over a sample held in memory, and the parts of the SDK the view uses.
import { caughtBy, chosenOf, fateOf, formsOf, hitsOf, inReach } from "../src/core/chosen";
import { addHighlight, changeHighlight, markedArticles, removeHighlight, restoreHighlight } from "../src/core/keptHighlights";
import type { Ctx } from "../src/core/net";
import { plainText } from "../src/core/text";
import type { Actions, Block, Post, SavedPage, Site, Word, WordSeen } from "../src/core/types";
import { wordProblem } from "../src/core/wordMatch";
import type { Sample } from "./data";
import { LINES } from "./short";
import { DOWN } from "./lists";
import { searchIn } from "./search";

/** The view never asks what Mini's Agent asks. */
type Handlers = { [K in Exclude<keyof Actions, `articles.look.${string}`>]: (input: Actions[K]["input"]) => Actions[K]["output"] | Promise<Actions[K]["output"]> };
/** The highlights are kept by the worker's own code, over a storage in memory. */
function memory(kept: Map<string, unknown>, data: Sample): Ctx {
  // biome-ignore lint/suspicious/noExplicitAny: a double of the host's untyped call
  const cap = async (_capability: string, op: string, a: any): Promise<any> => {
    if (op === "get") return { value: kept.get(a.key) ?? (data.saved.find((p) => `saved:${p.id}` === a.key) ?? null) };
    if (op === "getPrefix") return { entries: [...kept].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) };
    if (op === "compareExchange") { if (a.replacement.present) kept.set(a.key, structuredClone(a.replacement.value)); else kept.delete(a.key); return { swapped: true }; }
    throw new Error(op);
  };
  return { cap };
}
type From = (sel: { editable: boolean }) => { url?: string; title?: string } | null | undefined;
export interface Fake { mini: Record<string, unknown> & { call: (action: string, input: unknown) => Promise<unknown> }; calls: [string, unknown][]; opened: string[]; /** What was handed to other apps. */ shared: unknown[]; titles: string[]; /** Asks the view where selected text is from, as the SDK does. */ from: { now: From | null }; emit: (event: string, value: unknown) => void; go: (params: unknown) => void; /** A link to one post or page was pressed somewhere in Mini. */ openItem: (key: string) => void; fail: Map<string, Error>; data: Sample }

const NEW_DAYS = 14 * 86_400_000;
export function makeFake(data: Sample, o: { wait?: number; params?: unknown; picture?: (src: string) => Promise<string>; settings?: Record<string, unknown> } = {}): Fake {
  const gone = { sites: new Map<string, [Site, Post[]]>(), saved: new Map<string, SavedPage>() };
  const shared: unknown[] = [], calls: [string, unknown][] = [], opened: string[] = [], titles: string[] = [], from: Fake["from"] = { now: null }, fail = new Map<string, Error>();
  const heard = new Map<string, Set<(v: unknown) => void>>(), kv = new Map<string, unknown>();
  const highlights = memory(new Map(Object.entries(data.marks ?? {})), data);
  let onParams: ((p: unknown) => void) | null = null, onItem: ((key: string) => void) | null = null, made = 0;
  const need = <T,>(v: T | undefined): T => { if (v === undefined) throw new Error("It is not here any more."); return v; };
  const site = (id: string) => need(data.sites.find((s) => s.id === id));
  const page = (id: string) => need(data.saved.find((p) => p.id === id));
  const edit = (id: string, f: Partial<SavedPage>) => { data.saved = data.saved.map((p) => (p.id === id ? { ...p, ...f } : p)); return page(id); };
  const link = (id: string, savedId?: string) => { data.posts = data.posts.map((p) => { if (savedId ? p.id !== id : p.savedId !== id) return p; const { savedId: _s, ...rest } = p; return savedId ? { ...rest, savedId } : rest; }); };
  /** The person's words over the sample, as core/chosenStore.ts has them. */
  const chosen = () => chosenOf(data.words), hits = (p: Post) => hitsOf(formsOf(p, plainText(data.bodies[p.id] ?? "")), chosen().needles.values());
  const shown = (p: Post): Post => ({ ...p, ...fateOf(chosen(), { ...p, hits: hits(p) }) });
  const seenWord = (w: Word): WordSeen => ({ ...w, caught: data.posts.filter((p) => inReach(p) && caughtBy(chosen(), p.siteId, hits(p)).some((x) => x.id === w.id)).length });
  const act: Handlers = {
    "articles.site.find.v1": ({ url }) => {
      const host = new URL(url).hostname, feeds = data.feeds[host] ?? [];
      const mine = data.sites.find((s) => new URL(s.home).hostname === host);
      if (mine) return { feeds: [{ feed: mine.feed, home: mine.home, title: mine.title, perWeek: mine.perWeek, following: mine.id, latest: data.posts.filter((p) => p.siteId === mine.id).slice(0, 3).map((p) => ({ title: p.title, at: p.at, url: p.url })) }] };
      if (host === "192.168.1.1") return { feeds: [], note: "This address is not on the public web.", closed: true };
      return feeds.length ? { feeds } : { feeds, note: "This page does not offer its posts to other apps, so it cannot be followed. You can still save it." };
    },
    "articles.site.follow.v1": ({ feed, home, title, quiet }) => {
      const down = DOWN[feed], here = data.sites.find((s) => s.feed === feed);
      if (down) throw new Error(down);
      if (here) return { site: here };
      const found = Object.values(data.feeds).flat().find((f) => f.feed === feed);
      const s: Site = { id: `site${++made}`, title: title ?? found?.title ?? feed, home: home ?? feed, feed, addedAt: Date.now(), checkedAt: Date.now(), okAt: Date.now(), ...(found?.perWeek ? { perWeek: found.perWeek } : {}), ...(found?.via ? { via: found.via } : {}) };
      data.sites = [...data.sites, s];
      data.posts = [...data.posts, ...(found?.latest ?? []).map((l, i): Post => ({ ...(quiet && i ? { old: true as const } : {}), id: `${s.id}-${i}`, siteId: s.id, title: l.title, url: l.url, at: l.at ?? Date.now(), seenAt: Date.now(), summary: "", words: 600, ...(found?.via ? { bare: true, partial: true } : {}) }))];
      return { site: s, undo: { action: "articles.site.unfollow.v1", input: { id: s.id } } };
    },
    "articles.site.unfollow.v1": ({ id }) => { gone.sites.set(id, [site(id), data.posts.filter((p) => p.siteId === id)]); data.sites = data.sites.filter((s) => s.id !== id); data.posts = data.posts.filter((p) => p.siteId !== id); return { removed: true }; },
    "articles.site.restore.v1": ({ id }) => { const [s, posts] = need(gone.sites.get(id)); data.sites = [...data.sites, s]; data.posts = [...data.posts, ...posts]; return { site: s }; },
    "articles.site.update.v1": ({ id, ...change }) => { data.sites = data.sites.map((s) => (s.id === id ? { ...s, ...change } : s)); return { site: site(id) }; },
    "articles.refresh.v1": () => { data.sites = data.sites.map((s) => ({ ...s, checkedAt: Date.now() })); return { checked: data.sites.length, added: 0, failed: [] }; },
    "articles.sites.list.v1": () => ({ sites: data.sites }),
    "articles.posts.list.v1": ({ scope, siteId, keep = [] }) => {
      if (scope === "site") return { posts: data.posts.filter((p) => p.siteId === siteId).map(shown) };
      const all = data.posts.filter((p) => data.sites.some((x) => x.id === p.siteId)).map(shown);
      return { posts: all.filter((p) => !p.left && (keep.includes(p.id) || (!p.old && !p.readAt && Date.now() - p.seenAt < NEW_DAYS))), left: all.filter((p) => p.left).sort((a, b) => b.at - a.at) };
    },
    "articles.words.list.v1": () => ({ words: data.words.map(seenWord).sort((a, b) => b.addedAt - a.addedAt) }),
    "articles.words.add.v1": ({ kind, text, siteId }) => {
      const problem = wordProblem(text), had = data.words.find((w) => w.kind === kind && w.siteId === siteId && w.text.toLowerCase() === text.toLowerCase());
      if (problem) throw new Error(problem);
      if (had) return { word: seenWord(had), had: true };
      const word: Word = { id: `word${++made}`, kind, text, ...(siteId ? { siteId } : {}), addedAt: Date.now() + made };
      data.words = [...data.words, word];
      return { word: seenWord(word), undo: { action: "articles.words.remove.v1", input: { id: word.id } } };
    },
    "articles.words.remove.v1": ({ id }) => { const n = data.words.length; data.words = data.words.filter((w) => w.id !== id); return { removed: data.words.length < n }; },
    "articles.post.get.v1": ({ id }) => ({ post: shown(need(data.posts.find((p) => p.id === id))), body: data.bodies[id] === undefined ? null : { html: data.bodies[id] } }),
    "articles.posts.mark.v1": ({ items, read }) => { const ids = new Set(items.map((i) => i.id)); data.posts = data.posts.map((p) => { if (!ids.has(p.id)) return p; const { readAt: _r, ...rest } = p; return read ? { ...rest, readAt: Date.now() } : rest; }); return { changed: ids.size }; },
    "articles.lines.list.v1": ({ items }) => ({ lines: items.flatMap(({ siteId, id }) => { const text = kv.get(`line:${id}`); return typeof text === "string" ? [{ siteId, id, text }] : []; }) }),
    "articles.line.write.v1": ({ siteId, id }) => { const text = LINES[id]; if (text) kv.set(`line:${id}`, text); return { line: { siteId, id, ...(text ? { text } : {}) } }; },
    "articles.page.fetch.v1": ({ url }) => ({ url, html: data.pages[url] ?? `<html><head><title>A page of its own</title></head><body><p>This text was fetched from the page itself. It is long enough to count as something to read, as a real page would be, so that the preview shows what a person sees after they press the button.</p></body></html>` }),
    "articles.picture.fetch.v1": ({ url }) => ({ src: need(data.pictures[url]) }),
    "articles.saved.put.v1": ({ url, title, site: from, byline, blocks, picturesFound = 0, fromPost, auto }) => {
      const id = `page${++made}`, words = JSON.stringify(blocks).split(/\s+/).length;
      const p: SavedPage = { id, url, title, site: from ?? new URL(url).hostname, ...(byline ? { byline } : {}), excerpt: "", savedAt: Date.now(), words, bytes: 9000 + JSON.stringify(blocks).length, pictures: 0, picturesFound, pending: true, ...(auto ? { auto: true } : {}), ...(data.posts.find((x) => x.id === fromPost?.id)?.plays ? { plays: data.posts.find((x) => x.id === fromPost?.id)?.plays } : {}) };
      data.saved = [p, ...data.saved]; data.savedBlocks[id] = blocks as Block[];
      if (fromPost) link(fromPost.id, id);
      return { page: p, replaced: false };
    },
    "articles.saved.picture.v1": ({ id, n, src }) => { data.pictures[`${id}:${n}`] = src; const p = page(id); edit(id, { pictures: p.pictures + 1, bytes: p.bytes + src.length, ...(p.cover === undefined ? { cover: n } : {}) }); return { kept: true }; },
    "articles.saved.done.v1": ({ id }) => { const { pending: _p, ...rest } = page(id); data.saved = data.saved.map((x) => (x.id === id ? rest : x)); return { page: rest }; },
    "articles.saved.list.v1": () => ({ pages: data.saved, bytes: data.saved.reduce((n, p) => n + p.bytes, 0) }),
    "articles.saved.get.v1": ({ id }) => ({ page: page(id), body: { blocks: data.savedBlocks[id] ?? [] } }),
    "articles.saved.progress.v1": ({ id, progress, finished, keep }) => ({ page: edit(id, { ...(keep ? { auto: undefined } : {}), progress, openedAt: Date.now(), ...(finished ? { finishedAt: Date.now() } : {}) }) }),
    "articles.saved.remove.v1": ({ id }) => { gone.saved.set(id, page(id)); data.saved = data.saved.filter((p) => p.id !== id); link(id); return { removed: true }; },
    "articles.highlights.list.v1": async () => ({ articles: await markedArticles(highlights) }),
    "articles.highlight.add.v1": (input) => addHighlight(highlights, input),
    "articles.highlight.update.v1": async (input) => ({ article: await changeHighlight(highlights, input) }),
    "articles.highlight.remove.v1": async ({ article, id }) => { const r = await removeHighlight(highlights, article, id); return r ? { removed: true, article: r.article } : { removed: false }; },
    "articles.highlight.restore.v1": async ({ article, id }) => ({ article: await restoreHighlight(highlights, article, id) }),
    "articles.saved.restore.v1": ({ id }) => { const p = need(gone.saved.get(id)); data.saved = [p, ...data.saved]; return { page: p }; },
    "articles.search.v1": (input) => searchIn(data, input),
    "articles.search.ready.v1": () => ({ left: false }),
  };
  const call = async (action: string, input: unknown): Promise<unknown> => {
    calls.push([action, input]);
    if (o.wait) await new Promise((r) => setTimeout(r, (o.wait ?? 0) * (/find|fetch|picture/.test(action) ? 6 : action === "articles.line.write.v1" ? 12 : 1)));
    const e = fail.get(action);
    if (e) throw e;
    const out = structuredClone(await need((act as unknown as Record<string, (i: unknown) => unknown>)[action])(input));
    if (action === "articles.picture.fetch.v1" && o.picture) return { src: await o.picture((out as { src: string }).src) };
    return out;
  };
  const mini = {
    call, settings: o.settings ?? {}, view: { id: "main", params: o.params }, ready: async () => {},
    on: (event: string, f: (v: unknown) => void) => { const set = heard.get(event) ?? new Set(); heard.set(event, set.add(f)); return () => { set.delete(f); }; },
    onViewParams: (f: (p: unknown) => void) => { onParams = f; if (o.params) f(o.params); return () => { onParams = null; }; },
    shared: { onOpen: (f: (key: string) => void) => { onItem = f; return () => { onItem = null; }; } },
    onActive: (f: (on: boolean) => void) => { f(true); return () => {}; },
    ui: { setTitle: (t: string) => { titles.push(t); }, selectionFrom: (f: From) => { from.now = f; return () => { if (from.now === f) from.now = null; }; } },
    intents: { send: async (req: { intent: string; data: { url: string } }) => { if (req.intent === "open.url") opened.push(req.data.url); else shared.push(req); return { ok: true, handler: "dev.mini.browser" }; } },
    kv: { get: async (k: string) => { const m = /^savedpic:(.+):(\d+)$/.exec(k); return (m ? data.pictures[`${m[1]}:${m[2]}`] : kv.get(k)) ?? null; }, set: async (k: string, v: unknown) => { kv.set(k, v); } },
  };
  return { mini, calls, opened, shared, titles, from, fail, data, emit: (event, value) => { for (const f of heard.get(event) ?? []) f(value); }, go: (p) => onParams?.(p), openItem: (key) => onItem?.(key) };
}
