// What the screens show and what a press does to it. The worker keeps the truth; a change shows at once and is put back when it fails.
import type { StackToast } from "@mini/kit";
import { useEffect, useReducer } from "preact/hooks";
import { call, explain, noConnection } from "../api";
import { finds, formsOf, watchedFirst } from "../core/chosen";
import type { MarkedArticle } from "../core/highlights";
import type { Block, Post, SavedPage, Site, Word, WordSeen } from "../core/types";
import { needleOf } from "../core/wordMatch";
import { keptOf } from "./article";
import type { Filing } from "./topics/FileInTopics";
import { loadTopics } from "./topics/keep";
import { NONE, type Topics } from "./topics/model";
import { finishPending, offlineKeeper, savePage } from "../view/savePage";
import type { WordsPlace } from "./WordsPage";
import { plural } from "./words";
import { quoted } from "./wordWords";

export interface State {
  /** The first lists are here (or could not be read: `error`). */
  ready: boolean;
  error: string | null;
  sites: Site[];
  /** The edition: unread posts, and the ones read in this visit. */
  news: Post[];
  /** Posts that came while the person was reading, waiting to be shown. */
  waiting: Post[] | null;
  /** Posts of the last two weeks that the person's words keep out of New. */
  left: Post[];
  words: WordSeen[];
  /** The page about words that stands in for the list, and the post that "Fewer like this" is open for. */
  place: WordsPlace | null;
  fewer: Post | null;
  /** The names the person puts sites and saved pages under (topics/), and the site or page whose topics are being chosen. */
  topics: Topics;
  filing: Filing | null;
  saved: SavedPage[];
  /** The articles with highlights, the one marked last first. */
  marked: MarkedArticle[];
  /** Highlights whose words were not in their article when it was last open here, by id. */
  lost: ReadonlySet<string>;
  looking: boolean;
  offline: boolean;
  /** Every kept post of the sites asked about, newest first. */
  bySite: Record<string, Post[]>;
  /** Pages being saved now, by address: how many of their pictures are kept. */
  saving: Record<string, { pictures: number; of: number } | null>;
  toasts: StackToast[];
  said: string;
}

const FRESH: State = { ready: false, error: null, sites: [], news: [], waiting: null, left: [], words: [], place: null, fewer: null, topics: NONE, filing: null, saved: [], marked: [], lost: new Set(), looking: false, offline: false, bySite: {}, saving: {}, toasts: [], said: "" };
const AT_ONCE = 3;
const AGAIN_AFTER = 10 * 60_000;

export class Store {
  state: State = FRESH;
  private readonly heard = new Set<() => void>();
  /** Read in this visit: they stay in New, dimmed, until the next one. */
  private readonly keep = new Set<string>();
  private readonly asked = new Set<string>();
  private queue: string[] = [];
  private running = 0;
  private toastId = 0;
  private loadedAt = 0;

  set(patch: Partial<State>): void { this.state = { ...this.state, ...patch }; for (const f of this.heard) f(); }
  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }

  say(said: string): void { this.set({ said }); }
  toast(t: Omit<StackToast, "id">): void { this.set({ toasts: [...this.state.toasts.slice(-2), { duration: 5000, ...t, id: ++this.toastId }] }); }
  dismiss(id: StackToast["id"]): void { this.set({ toasts: this.state.toasts.filter((t) => t.id !== id) }); }
  failed(what: string, e: unknown): void { this.toast({ text: what, sub: noConnection(e) ? "There is no connection right now." : explain(e), kind: "danger", icon: "warn", duration: 7000 }); }

  /** Copies of new posts for the sites that are ready offline, made quietly while Articles is on screen. */
  private readonly copies = offlineKeeper({ onSaved: (page, post) => { this.keepPage(page); this.change(new Set([post.id]), (p) => ({ ...p, savedId: page.id })); } });
  private copy(): void {
    for (const site of this.state.sites) if (site.offline) { const { watched, rest } = watchedFirst(this.state.news.filter((p) => p.siteId === site.id)); this.copies.add(site, [...watched, ...rest]); }
  }
  stop(): void { this.copies.stop(); }
  /** Pages whose pictures were cut off (Mini was closed, the connection went) are finished one after another. */
  private async finish(): Promise<void> {
    for (const page of this.state.saved.filter((p) => p.pending)) {
      try { this.keepPage(await finishPending(page, (await call("articles.saved.get.v1", { id: page.id })).body)); } catch { /* the next visit tries again */ }
    }
  }

  private latest(): Promise<Post[]> { return call("articles.posts.list.v1", { scope: "new", keep: [...this.keep] }).then((r) => { this.set({ left: r.left ?? [] }); return r.posts; }); }

  /** The highlights; the ones on screen stay when they cannot be read. */
  private marked(): Promise<MarkedArticle[]> { return call("articles.highlights.list.v1", {}).then((r) => r.articles, () => this.state.marked); }

  /** Another window of Articles may have changed them. */
  async renewMarked(): Promise<void> { if (this.state.ready) this.set({ marked: await this.marked() }); }

  /** The Browser may have saved one since. The ones on screen stay when they cannot be read. */
  async renewSaved(current: () => boolean = () => true): Promise<void> {
    if (this.state.ready) await call("articles.saved.list.v1", {}).then(({ pages }) => { if (current()) this.set({ saved: pages }); }, () => {});
  }

  async load(): Promise<void> {
    try {
      const [{ sites }, news, { pages }, { words }, marked] = await Promise.all([call("articles.sites.list.v1", {}), this.latest(), call("articles.saved.list.v1", {}), call("articles.words.list.v1", {}), this.marked(), loadTopics(this)]);
      this.loadedAt = Date.now();
      this.set({ ready: true, error: null, sites, news, saved: pages, words, marked });
      this.copy();
      void this.finish();
    } catch (e) { this.set({ ready: true, error: explain(e) }); }
  }

  /** Looks for new posts. `quietly`: nobody pressed anything, so nothing on screen moves under the person (`settled` says if it may). */
  async look(quietly = false, settled: () => boolean = () => true): Promise<void> {
    if (this.state.looking || !this.state.sites.length) return;
    this.set({ looking: true, ...(quietly ? {} : { said: "Looking for new posts" }) });
    try {
      const { added } = await call("articles.refresh.v1", quietly ? {} : { force: true });
      const { sites } = await call("articles.sites.list.v1", {});
      const news = await this.latest();
      const offline = noConnection();
      const had = new Set(this.state.news.map((p) => p.id));
      const more = news.filter((p) => !had.has(p.id)).length;
      this.loadedAt = Date.now();
      if (added) this.forgetSitePosts();
      this.set({ sites, offline, looking: false, ...(quietly && more && !settled() ? { waiting: news } : { news, waiting: null }), ...(quietly ? {} : { said: more ? plural(more, "new post") : "Nothing more is new" }) });
      this.copy();
    } catch (e) {
      const offline = noConnection(e);
      this.set({ looking: false, offline });
      if (!quietly && !offline) this.failed("Could not look for new posts.", e);
      else if (!quietly) this.say("There is no connection right now");
    }
  }
  showWaiting(): void { if (this.state.waiting) this.set({ news: this.state.waiting, waiting: null }); }
  /**
   * What is kept, read again without asking any site: the hourly look, the Browser's Save and another window change it while this
   * view is away. Nothing moves under the person: unless `settled`, the rows of New stay where they are and more posts are offered.
   */
  private async kept(settled: () => boolean, hold: () => void): Promise<void> {
    for (let turn = 0; turn < 3; turn++) {
      const was = this.state;
      const [{ sites }, { posts, left = [] }, { pages }, { words }] = await Promise.all([call("articles.sites.list.v1", {}), call("articles.posts.list.v1", { scope: "new", keep: [...this.keep] }), call("articles.saved.list.v1", {}), call("articles.words.list.v1", {})]);
      const now = this.state;
      if (now.looking) return; // it brings the same, and newer
      // A press since then is newer than what was read.
      if (now.news !== was.news || now.saved !== was.saved || now.sites !== was.sites || now.words !== was.words) continue;
      const had = new Map(now.news.map((p) => [p.id, p])), here = new Map(posts.map((p) => [p.id, p])), follows = new Set(sites.map((s) => s.id));
      const more = posts.some((p) => !had.has(p.id));
      // Read in another window: it stays in its place, dimmed, as one read here does.
      const stay = now.news.filter((p) => follows.has(p.siteId)).map((p) => here.get(p.id) ?? { ...p, readAt: p.readAt ?? Date.now() });
      if (more || now.sites.some((s, i) => s.checkedAt !== sites[i]?.checkedAt)) this.forgetSitePosts();
      if (!settled()) hold();
      this.set({ sites, left, saved: pages, words, ...(settled() ? { news: posts, waiting: null } : { news: stay, waiting: more ? posts : null }) });
      this.copy();
      return;
    }
  }
  /** The view came back on screen: what changed meanwhile is shown or offered, and after a while the sites are asked too. `hold`: called right before rows may come above what is in sight. */
  async back(settled: () => boolean, hold: () => void = () => {}): Promise<void> {
    if (!this.state.ready) return;
    try { await this.kept(settled, hold); } catch { /* the lists of before stay */ }
    if (Date.now() - this.loadedAt < AGAIN_AFTER) return;
    if (settled()) this.keep.clear();
    await this.look(true, settled);
  }

  private forgetSitePosts(): void { this.asked.clear(); this.set({ bySite: {} }); }
  /** Asks for a site's kept posts once, a few sites at a time. */
  want(siteId: string): void {
    if (this.asked.has(siteId)) return;
    this.asked.add(siteId);
    this.queue.push(siteId);
    this.drain();
  }
  private drain(): void {
    while (this.running < AT_ONCE) {
      const id = this.queue.shift();
      if (id === undefined) return;
      this.running++;
      call("articles.posts.list.v1", { scope: "site", siteId: id })
        .then(({ posts }) => this.set({ bySite: { ...this.state.bySite, [id]: [...posts].sort((a, b) => b.at - a.at) } }))
        .catch(() => { this.asked.delete(id); })
        .finally(() => { this.running--; this.drain(); });
    }
  }

  private change(ids: ReadonlySet<string>, f: (p: Post) => Post): void {
    const each = (list: Post[]) => list.map((p) => (ids.has(p.id) ? f(p) : p));
    this.set({ news: each(this.state.news), left: each(this.state.left), bySite: Object.fromEntries(Object.entries(this.state.bySite).map(([k, v]) => [k, each(v)])) });
  }
  async mark(posts: Pick<Post, "id" | "siteId">[], read: boolean): Promise<void> {
    if (!posts.length) return;
    const ids = new Set(posts.map((p) => p.id));
    if (read) for (const id of ids) this.keep.add(id);
    const at = Date.now();
    const turn = (on: boolean) => this.change(ids, ({ readAt: _was, ...p }) => (on ? { ...p, readAt: at } : p));
    turn(read);
    try { await call("articles.posts.mark.v1", { items: posts.map(({ siteId, id }) => ({ siteId, id })), read }); }
    catch (e) { turn(!read); this.failed(read ? "Could not mark it as read." : "Could not mark it as unread.", e); }
  }
  async markAll(posts = this.state.news): Promise<void> {
    const unread = posts.filter((p) => !p.readAt);
    if (!unread.length) return;
    await this.mark(unread, true);
    this.toast({ text: unread.length === 1 ? "Marked 1 post as read." : `Marked ${unread.length} posts as read.`, duration: 8000, actions: [{ label: "Undo", run: () => this.mark(unread, false) }] });
  }

  // -------------------------------------------------------------- saved pages
  private keepPage(page: SavedPage): void {
    this.set({ saved: [page, ...this.state.saved.filter((p) => p.id !== page.id)].sort((a, b) => b.savedAt - a.savedAt) });
  }
  async save(input: { url: string; title?: string; post?: Post; blocks?: Block[] }): Promise<SavedPage | null> {
    const { url, post } = input;
    if (url in this.state.saving) return null;
    const step = (now: { pictures: number; of: number } | null) => this.set({ saving: { ...this.state.saving, [url]: now } });
    step(null);
    try {
      const blocks = post?.plays ? await keptOf(post, input.blocks) : input.blocks;
      // Its address is that of a service or a file, which says nothing about whose it is.
      const site = post?.plays && this.state.sites.find((s) => s.id === post.siteId)?.title;
      const page = await savePage({ url, ...(input.title ? { title: input.title } : {}), ...(site ? { site } : {}), ...(blocks ? { blocks } : {}), ...(post ? { fromPost: { siteId: post.siteId, id: post.id } } : {}) }, step);
      this.keepPage(page);
      if (post) this.change(new Set([post.id]), (p) => ({ ...p, savedId: page.id }));
      this.say(`Saved ${page.title}`);
      return page;
    } catch (e) { this.failed("Could not save the page.", e); return null; }
    finally { const { [url]: _done, ...rest } = this.state.saving; this.set({ saving: rest }); }
  }
  /** A copy Articles made by itself becomes a page the person saved. */
  async keepAuto(page: SavedPage): Promise<void> {
    try { this.keepPage((await call("articles.saved.progress.v1", { id: page.id, progress: page.progress ?? 0, keep: true })).page); this.say(`Saved ${page.title}`); }
    catch (e) { this.failed("Could not save the page.", e); }
  }
  async remove(page: SavedPage): Promise<void> {
    const was = this.state;
    const linked = new Set([...was.news, ...Object.values(was.bySite).flat()].filter((p) => p.savedId === page.id).map((p) => p.id));
    const unlink = () => this.change(linked, ({ savedId: _gone, ...p }) => p);
    this.set({ saved: was.saved.filter((p) => p.id !== page.id) });
    unlink();
    try { await call("articles.saved.remove.v1", { id: page.id }); }
    catch (e) { this.keepPage(page); this.change(linked, (p) => ({ ...p, savedId: page.id })); this.failed("Could not remove the page.", e); return; }
    this.toast({ text: "Removed from this device.", sub: page.title, duration: 8000, actions: [{ label: "Undo", run: async () => {
      try { this.keepPage((await call("articles.saved.restore.v1", { id: page.id })).page); this.change(linked, (p) => ({ ...p, savedId: page.id })); }
      catch (e) { this.failed("Could not put the page back.", e); }
    } }] });
  }
  /** S, and the row's own menu: a post is saved, or goes from Saved again. */
  keepOrRemove(post: Post): void {
    const saved = post.savedId ? this.state.saved.find((p) => p.id === post.savedId) : undefined;
    if (saved) void (saved.auto ? this.keepAuto(saved) : this.remove(saved));
    else void this.save({ url: post.url, title: post.title, post });
  }
  /** Several at once, with one way back for all of them. */
  async removeAll(pages: readonly SavedPage[]): Promise<void> {
    const gone: SavedPage[] = [], ids = new Set(pages.map((p) => p.id));
    const posts = new Map([...this.state.news, ...Object.values(this.state.bySite).flat()].flatMap((p) => (p.savedId && ids.has(p.savedId) ? [[p.id, p.savedId] as const] : [])));
    this.set({ saved: this.state.saved.filter((p) => !ids.has(p.id)) });
    const link = (list: readonly SavedPage[], on: boolean) => { const those = new Set(list.map((p) => p.id)), of = new Set([...posts].filter(([, page]) => those.has(page)).map(([post]) => post)); this.change(of, ({ savedId: _was, ...p }) => (on ? { ...p, savedId: posts.get(p.id) as string } : p)); };
    try { for (const p of pages) { await call("articles.saved.remove.v1", { id: p.id }); gone.push(p); } }
    catch (e) { for (const p of pages) if (!gone.includes(p)) this.keepPage(p); this.failed(gone.length ? "Could not remove all of them." : "Could not remove the pages.", e); }
    if (!gone.length) return;
    link(gone, false);
    this.toast({ text: `Removed ${plural(gone.length, "page")} from this device.`, duration: 8000, actions: [{ label: "Undo", run: async () => {
      try { for (const p of gone) this.keepPage((await call("articles.saved.restore.v1", { id: p.id })).page); link(gone, true); }
      catch (e) { this.failed("Could not put the pages back.", e); }
    } }] });
  }
  /** Finished, or as if it was never opened. The place it had comes back with Undo. */
  async setFinished(page: SavedPage, done: boolean): Promise<void> {
    const tell = async (progress: number, finished: boolean) => { const { page: now } = await call("articles.saved.progress.v1", { id: page.id, progress, finished }); this.set({ saved: this.state.saved.map((p) => (p.id === page.id ? now : p)) }); };
    try { await tell(done ? page.progress ?? 0 : 0, done); } catch (e) { this.failed("Could not change the page.", e); return; }
    this.toast({ text: done ? "Marked as finished." : "Marked as not started.", sub: page.title, duration: 8000, actions: [{ label: "Undo", run: () => tell(page.progress ?? 0, !!page.finishedAt).catch((e) => this.failed("Could not change it back.", e)) }] });
  }
  async progress(id: string, progress: number, finished: boolean): Promise<void> {
    try { const { page } = await call("articles.saved.progress.v1", { id, progress, ...(finished ? { finished } : {}) }); this.set({ saved: this.state.saved.map((p) => (p.id === id ? page : p)) }); }
    catch { /* the next scroll says it again */ }
  }

  // -------------------------------------------------------------- sites
  async follow(feed: { feed: string; home?: string; title?: string }): Promise<Site | null> {
    try {
      const { site } = await call("articles.site.follow.v1", feed);
      const news = await this.latest().catch(() => this.state.news);
      this.asked.delete(site.id);
      this.set({ sites: [...this.state.sites.filter((s) => s.id !== site.id), site], news });
      const brought = news.filter((p) => p.siteId === site.id).length;
      this.toast({ text: `You follow ${site.title} now.`, ...(brought ? { sub: brought === 1 ? "Its latest post is under New." : `Its ${brought} latest posts are under New.` } : {}), kind: "ok" });
      return site;
    } catch (e) { this.failed("Could not follow the site.", e); return null; }
  }
  /** The sites and what is new, read again after many of them changed at once. */
  async renew(): Promise<void> {
    try { const [{ sites }, news] = await Promise.all([call("articles.sites.list.v1", {}), this.latest()]); this.set({ sites, news, waiting: null }); this.copy(); }
    catch (e) { this.failed("Could not show the sites as they are now.", e); }
  }
  async updateSite(id: string, change: { title?: string; offline?: boolean }): Promise<void> {
    const was = this.state.sites;
    const swap = (site: Site) => this.set({ sites: this.state.sites.map((s) => (s.id === id ? site : s)) });
    const old = was.find((s) => s.id === id);
    if (!old) return;
    swap({ ...old, ...change });
    try { swap((await call("articles.site.update.v1", { id, ...change })).site); if (change.offline) this.copy(); } catch (e) { swap(old); this.failed("Could not change the site.", e); }
  }
  async checkSite(site: Site): Promise<void> {
    try {
      const { added } = await call("articles.refresh.v1", { id: site.id });
      const { sites } = await call("articles.sites.list.v1", {});
      const had = new Set(this.state.left.map((p) => p.id));
      this.asked.delete(site.id);
      this.set({ sites, news: await this.latest() });
      this.want(site.id);
      const left = this.state.left.filter((p) => p.siteId === site.id && !had.has(p.id)).length;
      this.toast({ text: added > left ? `${plural(added - left, "new post")} from ${site.title}.` : `Nothing more from ${site.title}.`, ...(left ? { sub: `${left} left out by your words.` } : {}) });
    } catch (e) { this.failed("Could not check the site.", e); }
  }
  async unfollow(site: Site): Promise<void> {
    const { sites, news, left } = this.state, others = (p: Post) => p.siteId !== site.id;
    this.set({ sites: sites.filter((s) => s.id !== site.id), news: news.filter(others), left: left.filter(others) });
    try { await call("articles.site.unfollow.v1", { id: site.id }); }
    catch (e) { this.set({ sites, news, left }); this.failed("Could not unfollow the site.", e); return; }
    this.toast({ text: `You no longer follow ${site.title}.`, duration: 8000, actions: [{ label: "Undo", run: async () => {
      try { const back = (await call("articles.site.restore.v1", { id: site.id })).site; this.asked.delete(site.id); this.set({ sites: [...this.state.sites.filter((s) => s.id !== back.id), back], news: await this.latest() }); }
      catch (e) { this.failed("Could not follow the site again.", e); }
    } }] });
  }

  // -------------------------------------------------------------- the person's words
  /** Opens a page about words in place of the list, or with null goes back to the list. */
  go(place: WordsPlace | null): void { this.set({ place }); if (place) void call("articles.words.list.v1", {}).then(({ words }) => this.set({ words })).catch(() => { /* the counts are those of before */ }); }

  /** The lists as they are after a word came or went. Nothing on screen is emptied for it. */
  private async sorted(): Promise<void> {
    const [news, { words }] = await Promise.all([this.latest(), call("articles.words.list.v1", {})]);
    this.set({ news, words, waiting: null });
    for (const id of Object.keys(this.state.bySite)) { this.asked.delete(id); this.want(id); }
    this.copy();
  }
  async addWord(w: Pick<Word, "kind" | "text" | "siteId">, quietly = false): Promise<boolean> {
    const was = this.state.news;
    // What its title and first lines tell goes at once; the worker looks in the texts too.
    if (w.kind === "left") { const n = needleOf(w.text); this.set({ news: was.filter((p) => p.watched?.length || (w.siteId && p.siteId !== w.siteId) || !finds(formsOf(p), n)) }); }
    try {
      const { word, had } = await call("articles.words.add.v1", w);
      await this.sorted();
      if (quietly) return true;
      const now = new Set(this.state.news.map((p) => p.id)), gone = was.filter((p) => !now.has(p.id)).length, first = this.state.news.filter((p) => p.watched?.includes(word.text)).length;
      const name = quoted(word.text), site = this.state.sites.find((s) => s.id === word.siteId)?.title;
      const text = had ? (w.kind === "watched" ? `You watch for ${name} already.` : w.kind === "left" ? `${name} is left out already.` : `${name} is one of its words already.`)
        : w.kind === "watched" ? `You watch for ${name} now.` : w.kind === "left" ? `Left out: ${name}${site ? `, from ${site}` : ""}.` : this.state.words.filter((x) => x.kind === "only" && x.siteId === word.siteId).length > 1 ? `Posts that mention ${name} come from ${site} too.` : `Only posts that mention ${name} come from ${site} now.`;
      const sub = had ? undefined : w.kind === "watched" ? (first ? `${plural(first, "post")} ${first === 1 ? "comes" : "come"} first now.` : "Posts that mention it will come first.") : gone ? `${plural(gone, "post")} moved out of New.` : w.kind === "left" ? "Posts that mention it will wait under their site." : undefined;
      this.toast({ text, ...(sub ? { sub } : {}), duration: 8000, ...(had ? {} : { actions: [{ label: "Undo", run: () => this.removeWord(word, true) }] }) });
      return true;
    } catch (e) { this.set({ news: was }); this.failed("Could not change your words.", e); return false; }
  }
  async removeWord(word: Word, quietly = false): Promise<void> {
    const { words, news } = this.state, had = new Set(news.map((p) => p.id));
    this.set({ words: words.filter((w) => w.id !== word.id) });
    try {
      await call("articles.words.remove.v1", { id: word.id });
      await this.sorted();
    } catch (e) { this.set({ words }); this.failed("Could not change your words.", e); return; }
    const back = this.state.news.filter((p) => !had.has(p.id)).length;
    if (quietly) { this.say(`Removed ${quoted(word.text)}`); return; }
    const { kind, text, siteId } = word;
    this.toast({ text: `Removed ${quoted(text)}.`, ...(back ? { sub: `${plural(back, "post")} ${back === 1 ? "is" : "are"} back under New.` } : {}), duration: 8000, actions: [{ label: "Undo", run: async () => { await this.addWord({ kind, text, ...(siteId ? { siteId } : {}) }, true); } }] });
  }
}

export function useStore(store: Store): State {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store.listen(() => again(0)), [store]);
  return store.state;
}
