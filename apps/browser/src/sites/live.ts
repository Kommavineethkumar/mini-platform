// The pages from this computer that are open here, followed while the Editor listens (./link): the errors each has since it last
// loaded or took in new code, with the file and line they come from, and what became of it after a save. A page is read with one
// short script (page/site.js) and the engine's own log; nothing is written into it, and nothing is kept once the Editor is gone.
import { effect } from "@preact/signals";
import { fitSites, type Site, type SiteAfter, type SiteError, type SitesState } from "@mini/sdk/site";
import { onThisComputer } from "../core/onThisComputer";
import type { Tab } from "../core/types";
import { mini } from "../mini";
import { control, evalIn, pages, visible } from "../pages";
import { asData, bodyOf } from "../partcode/page/raw";
import realSource from "../partcode/page/real.js?raw";
import { activeTab, dispatch, tabs } from "../state";
import { FORM_DIRTY_SCRIPT } from "../tabManager";
import { wv, type WebviewEvent } from "../webview";
import { addressOf, errorsOf, type Overlay, type Said, saidSince } from "./core";
import ringSource from "./page/ring.js?raw";
import siteSource from "./page/site.js?raw";
import { type Picture, pictureOf, placeOf, type Seen, seenIn, shoot, type Shot } from "./shots";

const MAX = 4, POLL_MS = 120, QUIET_MS = 300;
/** How long a page that takes in new code by itself may need to build it, and one that cannot may need to be loaded again by its own tool. */
const BUILD_MS = 4000, ALONE_MS = 500, LOAD_MS = 8000;
/** How often the page used last, and any with errors, is looked at. */
const AGAIN_MS = 2000;
/** What a page needs to draw new code, and how far apart the two pictures are that tell what moves by itself. */
const DRAW_MS = 350, MOVES_MS = 250;
/** Longer pages are looked at only where they are in sight: a picture of all of it would take too long. In its own px. */
const LONG = 7000;

interface Look { born: number; hot: number; live: boolean; ready: boolean; moved: number; uses: boolean; overlay: Overlay | null; blank: boolean; high: number }
interface Page { wvId: string; url: string; at: number; busy: boolean; errors: SiteError[]; total: number; after?: Site["after"]; /** A read is going, and another one was asked for. */ reading: boolean; again: boolean; /** Reads in a row that the page did not answer. */ missed: number; /** What the build shows over it. */ over: string; /** How it looked when the person began to change a file, and what the last save changed. */ was?: Shot; seen?: Seen }

const REAL = bodyOf(realSource), SCRIPT = bodyOf(siteSource);
export const siteScript = (ask: Record<string, unknown>): string => `${SCRIPT}(${asData(ask)}, ${ask.do === "find" ? REAL : "null"})`;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
/** What the script answered, checked: a page can patch anything it uses. */
function lookOf(v: unknown): Look | null {
  const o = v as Record<string, unknown> | null, over = o?.overlay as Record<string, unknown> | null | undefined;
  if (!o || typeof o !== "object" || !num(o.born)) return null;
  const words = str(over?.words, 1000);
  return { born: num(o.born), hot: num(o.hot), live: o.live === true, ready: o.ready === true, moved: num(o.moved), uses: o.uses === true, overlay: words ? { words, place: str(over?.place, 1000) } : null, blank: o.blank === true, high: num(o.high) };
}

export interface SitesDeps {
  publish(state: SitesState): void;
  now?(): number;
  sleep?(ms: number): Promise<void>;
}

const mine = (t: Tab): boolean => !t.private && !t.agent && !!pages.value[t.id]?.wvId && onThisComputer(t.url);

export class Sites {
  private readonly known = new Map<string, Page>();
  private readonly offs: (() => void)[] = [];
  private readonly soon = new Map<string, ReturnType<typeof setTimeout>>();
  /** Being looked at after a save. */
  private readonly checking = new Set<string>();
  private closed = false;
  private asks = 0;
  private save = "";
  private said = "";
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly d: SitesDeps) {
    this.now = d.now ?? Date.now;
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  begin(): void {
    const looking = setInterval(() => {
      let front = true;
      for (const [id, p] of this.known) { if ((front || p.total) && !p.busy && !p.reading) void this.changed(id, p); front = false; }
    }, AGAIN_MS);
    this.offs.push(wv.onEvent((e) => this.heard(e)), effect(() => this.follow()), () => clearInterval(looking));
  }
  close(): void {
    this.closed = true;
    for (const off of this.offs.splice(0)) off();
    for (const t of this.soon.values()) clearTimeout(t);
    this.soon.clear();
    this.known.clear();
  }

  /** Bring a page's tab forward. */
  show(id: string): boolean {
    if (!this.known.has(id)) return false;
    void dispatch({ type: "activate", id, now: this.now() });
    mini.ui.openView({ view: "main" });
    return true;
  }

  /** Files were just written: what becomes of each page. A later save takes over from an earlier one. */
  check(save: string, files: readonly string[]): void {
    this.save = save;
    for (const id of this.known.keys()) void this.after(id, save, files).catch(() => this.settle(id, save, "same"));
  }

  /** The person begins to change a file: how the page they are building looks now. Of the page used last, and only of one. */
  before(): void {
    const [id, p] = [...this.known][0] ?? [];
    if (id && p && !p.busy && !p.total) void this.shot(id, p).then((s) => { if (s && this.known.get(id) === p && !this.checking.has(id)) p.was = s; });
  }
  /** The part the last save changed, before and after. */
  picture(id: string): Picture | null {
    const seen = this.known.get(id)?.seen;
    return seen ? pictureOf(seen) : null;
  }

  // ---- which pages

  private follow(): void {
    const here = tabs.value.tabs.filter(mine).sort((a, b) => b.lastActive - a.lastActive).slice(0, MAX), ids = new Set(here.map((t) => t.id));
    for (const id of this.known.keys()) if (!ids.has(id)) this.known.delete(id);
    // The one used last first.
    for (const t of here) {
      const wvId = pages.value[t.id]?.wvId ?? "", was = this.known.get(t.id), same = was?.wvId === wvId && was.url === t.url;
      this.known.delete(t.id);
      this.known.set(t.id, was && same ? was : { wvId, url: t.url, at: was?.at ?? this.now(), busy: true, errors: [], total: 0, reading: false, again: false, missed: 0, over: "" });
      if (!same) this.readSoon(t.id, 0);
    }
    this.tell();
  }

  private heard(e: WebviewEvent): void {
    const id = [...this.known].find(([, p]) => p.wvId === e.id)?.[0];
    if (!id) return;
    if (e.event === "console") this.readSoon(id, 150);
    else if (e.event === "loaded" || (e.event === "loading" && e.loading === false)) this.readSoon(id, 50);
  }

  private tell(): void {
    if (this.closed) return;
    const by = new Map(tabs.peek().tabs.map((t) => [t.id, t]));
    const state = fitSites([...this.known].map(([id, p]): Site => ({
      id, address: addressOf(p.url), title: by.get(id)?.title ?? "", at: p.at, busy: p.busy, errors: p.errors, total: p.total, ...(p.after ? { after: p.after } : {}),
    })));
    const text = JSON.stringify(state);
    if (text !== this.said) { this.said = text; this.d.publish(state); }
  }

  // ---- how a page is

  private async look(id: string, ask: Record<string, unknown>): Promise<Look | null> {
    return lookOf(await evalIn<unknown>(id, siteScript(ask)).catch(() => null));
  }

  private readSoon(id: string, ms: number): void {
    clearTimeout(this.soon.get(id));
    this.soon.set(id, setTimeout(() => { this.soon.delete(id); void this.read(id); }, ms));
  }

  /** Read a page's errors again. One read at a time for each page; asked for meanwhile, it is read once more. */
  private async read(id: string): Promise<void> {
    const p = this.known.get(id);
    if (!p || this.closed) return;
    if (p.reading) { p.again = true; return; }
    p.reading = true;
    try {
      const now = await this.look(id, { do: "look" });
      // It is still on its way, or runs no scripts.
      if (!now && this.known.get(id) === p && p.missed++ < 5) { this.readSoon(id, 500); return; }
      if (now) p.missed = 0;
      const log = await wv.consoleLog(p.wvId, { levels: ["error"], limit: 500 }).catch(() => null);
      const at = now ? Math.max(now.born, now.hot) : p.at;
      const said = saidSince(log?.entries ?? [], at, now?.overlay ?? null, new URL(p.url).origin);
      const errors = errorsOf(said, await this.real(id, said));
      if (this.known.get(id) !== p || this.closed) return;
      const over = now?.overlay?.words ?? "";
      // The build read the files when it began to show this, which no address and no load tells.
      p.at = over ? (over === p.over ? p.at : this.now()) : at;
      p.over = over; p.errors = errors; p.total = errors.length;
      // While it is looked at after a save, the check says when it is done.
      p.busy = this.checking.has(id) || now?.ready === false;
      this.tell();
    } finally {
      p.reading = false;
      if (p.again) { p.again = false; this.readSoon(id, 0); }
    }
  }

  /** For each error with a served place, the file and line it was built from, as the page's own server says. */
  private async real(id: string, said: readonly Said[]): Promise<({ file: string; base?: string; line: number } | null)[]> {
    const which = said.flatMap((s, i) => (s.from ? [{ i, ...s.from }] : [])), out = said.map(() => null as { file: string; base?: string; line: number } | null);
    if (!which.length) return out;
    const n = ++this.asks;
    if (!(await evalIn(id, siteScript({ do: "find", n, places: which.map(({ url, line }) => ({ url, line })) })).catch(() => false))) return out;
    for (let waited = 0; waited < 3000; waited += 60) {
      const got = (await evalIn<unknown>(id, siteScript({ do: "take", n })).catch(() => null)) as { done?: unknown; places?: unknown } | null;
      if (!got) return out;
      if (got.done === true && Array.isArray(got.places)) {
        got.places.forEach((v, k) => {
          const f = v as Record<string, unknown> | null, i = which[k]?.i, file = str(f?.file, 1000), line = num(f?.line);
          if (i !== undefined && file && Number.isInteger(line) && line > 0) out[i] = { file, line, ...(str(f?.base, 1000) ? { base: str(f?.base, 1000) } : {}) };
        });
        return out;
      }
      await this.sleep(60);
    }
    return out;
  }

  /** Another tool, or the Agent, may have changed the code: no event says that a page took it in, or that its build broke. */
  private async changed(id: string, p: Page): Promise<void> {
    const now = await this.look(id, { do: "look" });
    if (now && this.known.get(id) === p && (Math.max(now.born, now.hot) > p.at || (now.overlay?.words ?? "") !== p.over)) this.readSoon(id, QUIET_MS);
  }

  // ---- how it looks

  private async shot(id: string, p: Page): Promise<Shot | null> {
    const now = await this.look(id, { do: "look" });
    return now && !now.blank && !now.overlay ? shoot(p.wvId, now.high > LONG) : null;
  }

  /** Beside how it looked before the change: said, and shown on the page itself while that is in sight. */
  private async compare(id: string, save: string): Promise<void> {
    const p = this.known.get(id), was = p?.was;
    if (!p || !was) return;
    const still = () => this.known.get(id) === p && save === this.save && !this.closed;
    await this.sleep(DRAW_MS);
    const one = still() ? await this.shot(id, p) : null;
    if (!one) return;
    await this.sleep(MOVES_MS);
    const two = still() ? await this.shot(id, p) : null;
    if (!still() || !p.after || p.after.save !== save) return;
    const seen = seenIn(was, one, two), sight = visible.peek() && activeTab.peek()?.id === id;
    p.was = one;
    if (seen) p.seen = seen; else delete p.seen;
    p.after = { ...p.after, look: seen ? "changed" : "same", ...(sight ? { sight: true as const } : {}) };
    this.tell();
    const at = seen && sight ? placeOf(seen) : null;
    if (at) void evalIn(id, `${bodyOf(ringSource)}(${asData({ ...at, words: "Your save changed this", color: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() })})`).catch(() => { /* the page went on */ });
  }

  // ---- after a save

  private settle(id: string, save: string, what: SiteAfter): void {
    const p = this.known.get(id);
    if (!p || save !== this.save || this.closed) return;
    this.checking.delete(id);
    p.after = { save, what };
    delete p.seen;
    if (what === "same" || what === "waits") { p.busy = false; this.tell(); }
    else void this.read(id).then(() => this.compare(id, save));
  }

  private async after(id: string, save: string, files: readonly string[]): Promise<void> {
    const began = this.now(), going = () => save === this.save && this.known.has(id) && !this.closed, done = (what: SiteAfter) => this.settle(id, save, what);
    const first = await this.look(id, { do: "watch", files });
    if (!going()) return;
    if (!first || (!first.live && !first.uses)) { done("same"); return; }
    const p = this.known.get(id);
    this.checking.add(id);
    if (p) { p.busy = true; this.tell(); }
    let asked = false;
    for (;;) {
      await this.sleep(POLL_MS);
      const s = await this.look(id, { do: "look", files }), waited = this.now() - began;
      if (!going()) return;
      // Between two documents nothing answers.
      if (!s) { if (waited > LOAD_MS) { done("loaded"); return; } continue; }
      if (s.born > first.born) { if (s.ready || waited > LOAD_MS) { done("loaded"); return; } continue; }
      if (asked) { if (waited > LOAD_MS) { done("same"); return; } continue; }
      const took = Math.max(s.hot >= began - QUIET_MS ? s.hot : 0, s.live ? s.moved : 0), broke = s.overlay && s.overlay.words !== first.overlay?.words;
      if (broke || (took && (this.now() - took >= QUIET_MS || waited > BUILD_MS))) {
        // The code that draws the page had stopped and does not begin again by itself. Nothing is on it that loading it again could lose.
        if (first.blank && s.blank && !s.overlay) { asked = true; await control(id, "reload"); continue; }
        done("updated");
        return;
      }
      if (took) continue;
      if (s.live) { if (waited > BUILD_MS) { done("same"); return; } continue; }
      if (waited < ALONE_MS) continue;
      // It uses the file and nothing brings the new one to it. Not over something the person typed there.
      if ((await evalIn<unknown>(id, FORM_DIRTY_SCRIPT).catch(() => false)) === true) { done("waits"); return; }
      if (!going()) return;
      asked = true;
      await control(id, "reload");
    }
  }
}
