// One reading of the short version: which posts it holds, and their lines as they come. A press asks for at most AT_MOST lines, AT_ONCE at
// a time, one post in each call; whatever has no line by then stands in its own first sentence. Nothing here runs without a press.
import { useEffect, useReducer } from "preact/hooks";
import { call, noConnection } from "../api";
import { orderQuietFirst, SHOWN_PER_SITE } from "../core/cadence";
import { watchedFirst } from "../core/chosen";
import { ownLine } from "../core/lines";
import { storiesOf, type Story } from "../core/stories";
import type { LineStop, Post, Site } from "../core/types";

export const AT_MOST = 20;
export const AT_ONCE = 3;
/** The short version is offered from this many new posts on. */
export const FROM = 3;
/** Misses in a row that mean it is not the posts. */
const MISSES = 3;
/** The worker answers before this. When Mini itself does not, the line stops waiting here. */
const PATIENCE = 70_000;

export interface Line { text: string; /** In the post's own words. */ own: boolean }
export interface ShortGroup { siteId: string; shown: Story<Post>[]; folded: Story<Post>[] }
export type Stop = LineStop | "trouble";
export interface ShortState {
  open: boolean;
  groups: ShortGroup[];
  unfolded: ReadonlySet<string>;
  /** By post id. A post that is on the page and not here waits for its line. */
  lines: Readonly<Record<string, Line>>;
  /** Why no more lines come, when they stopped. */
  stop: Stop | null;
  /** On the page in their own words only because AT_MOST was reached. */
  left: number;
}

/** Stands for a site where the posts with a watched word are. */
export const WATCHED = "watched";
/** What the person watches for, then the posts by site in the order of New, a story under the first of its sites, each site's rest folded as New folds it. */
export function groupsOf(sites: Site[], posts: Post[]): ShortGroup[] {
  const { watched, rest } = watchedFirst(posts), known = new Set(sites.map((s) => s.id));
  const stories = storiesOf([...watched.filter((p) => known.has(p.siteId)), ...orderQuietFirst(sites, rest).flatMap((g) => [...g.shown, ...g.folded])]);
  const bySite = new Map<string, Story<Post>[]>();
  for (const s of stories) { const id = s.lead.watched ? WATCHED : s.lead.siteId, list = bySite.get(id); if (list) list.push(s); else bySite.set(id, [s]); }
  return [...bySite].map(([siteId, all]) => {
    const show = siteId === WATCHED || all.length === SHOWN_PER_SITE + 1 ? all.length : SHOWN_PER_SITE;
    return { siteId, shown: all.slice(0, show), folded: all.slice(show) };
  });
}

const CLOSED: ShortState = { open: false, groups: [], unfolded: new Set(), lines: {}, stop: null, left: 0 };
interface Answer { text?: string; stop?: LineStop; failed?: true }

export class ShortRun {
  state: ShortState = CLOSED;
  private readonly heard = new Set<() => void>();
  private queue: Post[] = [];
  private readonly flying = new Map<string, Promise<Answer>>();
  private running = 0;
  private missed = 0;
  /** First lines that a site writes under more than one post ("The full report is on our site."): they say nothing about any of them. */
  private echoes: ReadonlySet<string> = new Set();
  /** Queued or asked in this opening. */
  private readonly asked = new Set<string>();
  /** Which opening this is: an answer for an earlier one changes nothing on the page. */
  private visit = 0;

  private set(patch: Partial<ShortState>): void { this.state = { ...this.state, ...patch }; for (const f of this.heard) f(); }
  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }

  /** The stories on the page now. */
  stories(): Story<Post>[] { return this.state.groups.flatMap((g) => (this.state.unfolded.has(g.siteId) ? [...g.shown, ...g.folded] : g.shown)); }
  /** Every post they stand for, in reading order. */
  posts(): Post[] { return this.stories().flatMap((s) => [s.lead, ...s.also]); }
  /** How many lines are still being written. */
  waiting(): number { return this.stories().filter((s) => !this.state.lines[s.lead.id]).length; }

  open(sites: Site[], news: Post[]): void {
    this.visit++;
    this.queue = [];
    this.asked.clear();
    const unread = news.filter((p) => !p.readAt), once = new Set<string>();
    this.echoes = new Set(unread.map((p) => p.summary).filter((s) => once.has(s) || !once.add(s)));
    this.set({ ...CLOSED, open: true, groups: groupsOf(sites, unread) });
    void this.press();
  }
  /** Lines on their way are finished and kept for next time; no other is asked for. */
  close(): void { this.visit++; this.queue = []; this.set({ ...CLOSED }); }
  unfold(siteId: string): void {
    this.set({ unfolded: new Set([...this.state.unfolded, siteId]) });
    // Nothing can be written now, as the page says already.
    if (this.state.stop) this.set({ lines: { ...this.inOwnWords(this.missing()), ...this.state.lines } });
    else void this.press();
  }
  /** Once more, or further: for the posts that stand in their own words. */
  again(): void {
    for (const [id, l] of Object.entries(this.state.lines)) if (l.own) this.asked.delete(id);
    this.set({ stop: null, left: 0, lines: Object.fromEntries(Object.entries(this.state.lines).filter(([, l]) => !l.own)) });
    void this.press();
  }

  private inOwnWords(posts: Post[]): Record<string, Line> {
    return Object.fromEntries(posts.map((p) => [p.id, { text: ownLine(this.echoes.has(p.summary) ? { ...p, summary: "" } : p), own: true }]));
  }
  private missing(): Post[] { return this.stories().map((s) => s.lead).filter((p) => !this.state.lines[p.id]); }

  /** One press: the lines that are kept already, and AT_MOST new ones for what has none. */
  private async press(): Promise<void> {
    const visit = this.visit, all = this.missing().filter((p) => !this.asked.has(p.id)), missing = all.filter((p) => !p.plays);
    // Something to watch or to hear stands with its title, and no line is asked for.
    if (missing.length < all.length) this.set({ lines: { ...this.state.lines, ...this.inOwnWords(all.filter((p) => p.plays)) } });
    for (const p of missing) this.asked.add(p.id);
    this.missed = 0;
    const settled = new Set<string>(), kept: Record<string, Line> = {};
    try {
      const { lines } = await call("articles.lines.list.v1", { items: missing.map(({ siteId, id }) => ({ siteId, id })) });
      for (const l of lines) { settled.add(l.id); if (l.text) kept[l.id] = { text: l.text, own: false }; }
    } catch { /* they are asked for one by one */ }
    if (visit !== this.visit) return;
    const rest = missing.filter((p) => !settled.has(p.id)), later = rest.splice(AT_MOST);
    this.set({ lines: { ...this.state.lines, ...this.inOwnWords([...missing.filter((p) => settled.has(p.id)), ...later]), ...kept }, left: this.state.left + later.length });
    this.queue.push(...rest);
    this.pump();
  }

  private pump(): void {
    while (this.running < AT_ONCE) {
      const post = this.queue.shift();
      if (!post) return;
      const visit = this.visit;
      this.running++;
      void this.ask(post).then((r) => { if (visit === this.visit) this.take(post, r); }).finally(() => { this.running--; this.pump(); });
    }
  }
  private take(post: Post, r: Answer): void {
    this.missed = r.failed ? this.missed + 1 : 0;
    const stop = this.state.stop ?? r.stop ?? (this.missed >= MISSES ? "trouble" : null);
    const lines = { ...this.state.lines, ...(r.text ? { [post.id]: { text: r.text, own: false } } : this.inOwnWords([post])) };
    this.set({ stop, lines: stop ? { ...lines, ...this.inOwnWords(this.queue.splice(0)) } : lines });
  }
  private ask({ siteId, id }: Post): Promise<Answer> {
    const on = this.flying.get(id); // on its way since an opening before this one
    if (on) return on;
    if (noConnection()) return Promise.resolve({ stop: "offline" });
    let timer = 0;
    const slow = new Promise<Answer>((done) => { timer = window.setTimeout(() => done({ failed: true }), PATIENCE); });
    const work = call("articles.line.write.v1", { siteId, id }).then(
      ({ line, stop, failed }): Answer => ({ ...(line.text ? { text: line.text } : {}), ...(stop ? { stop } : {}), ...(failed ? { failed } : {}) }),
      (e): Answer => (noConnection(e) ? { stop: "offline" } : { failed: true }),
    );
    const answer = Promise.race([work, slow]).finally(() => { clearTimeout(timer); this.flying.delete(id); });
    this.flying.set(id, answer);
    return answer;
  }
}

export function useShortRun(run: ShortRun): ShortState {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => run.listen(() => draw(0)), [run]);
  return run.state;
}
