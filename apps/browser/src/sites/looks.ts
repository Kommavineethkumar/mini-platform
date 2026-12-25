// What became of the page being built after somebody else changed its code (`coding.look`, @mini/sdk/page-look): kept as it looks when
// the Agent begins to work, and looked at again once it ended. Pictures stay in memory, a few chats' worth, and go to the asking app
// only for a key it gave, on its own call.
import { fitLooks, type Look as Told, LOOK_KEYS, type LooksState } from "@mini/sdk/page-look";
import { mini } from "../mini";
import { control, evalIn, pages } from "../pages";
import { dispatch } from "../state";
import { FORM_DIRTY_SCRIPT } from "../tabManager";
import { wv } from "../webview";
import { addressOf, saidSince } from "./core";
import { beside, lookAt, ownPages, shotOf } from "./read";
import { type Picture, pictureOf, type Seen, type Shot } from "./shots";

/** How many pages are kept for one key: the one being built, and perhaps the one beside it. */
const PAGES = 2;
const POLL_MS = 150, LOAD_MS = 8000;

interface Kept { id: string; wvId: string; url: string; at: number; shot: Shot }
interface Entry { kept: Promise<Kept[]>; /** Being looked at again. */ busy?: true; told?: Told; seen?: Seen; page?: string }

export interface LooksDeps { publish(state: LooksState): void; now?(): number; sleep?(ms: number): Promise<void> }

export class Looks {
  private readonly by = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(private readonly d: LooksDeps) {
    this.now = d.now ?? Date.now;
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** The Agent begins: how the pages look now. */
  hold(key: string): void {
    // The Agent's window and its side panel both say it when the same chat is in both.
    if (this.by.has(key)) return;
    const at = this.now();
    const kept = Promise.all(ownPages(PAGES).map(async (t): Promise<Kept | null> => {
      const wvId = pages.peek()[t.id]?.wvId, shot = wvId ? await shotOf(t.id, wvId) : null;
      return wvId && shot ? { id: t.id, wvId, url: t.url, at, shot } : null;
    })).then((all) => all.filter((k) => k !== null), () => []);
    // The oldest goes first, and before those the ones that came to nothing.
    const old = [...this.by].sort((a, b) => Number(!!a[1].told) - Number(!!b[1].told)).filter(([, e]) => !e.busy);
    for (const [k] of old.slice(0, Math.max(0, this.by.size + 1 - LOOK_KEYS))) this.by.delete(k);
    this.by.set(key, { kept });
    this.tell();
  }

  /** It ended, and wrote these files. Of the pages that took them in, the first that looks otherwise, else the first. */
  async turn(key: string, files: readonly string[]): Promise<void> {
    const e = this.by.get(key);
    if (!e || e.busy || e.told) return;
    e.busy = true;
    try { await this.compare(key, e, files); } finally { delete e.busy; }
  }
  private async compare(key: string, e: Entry, files: readonly string[]): Promise<void> {
    const still = () => this.by.get(key) === e;
    let best: { page: Kept; seen: Seen | null } | null = null;
    for (const k of await e.kept) {
      if (!still() || !(await this.took(k, files, still))) continue;
      const r = await beside(k.id, k.wvId, k.shot, still, this.sleep);
      if (!still()) return;
      if (r && (!best || (r.seen && !best.seen))) best = { page: k, seen: r.seen };
      // Broken now: there is nothing to compare, and that is what to say.
      if (!r && !best) best = { page: k, seen: null };
      if (best?.seen) break;
    }
    if (!still() || !best) return;
    const { page, seen } = best, errors = await this.errors(page);
    if (!still()) return;
    if (seen) e.seen = seen; else delete e.seen;
    e.page = page.id;
    e.told = { key, address: addressOf(page.url), look: seen ? "changed" : "same", errors, at: this.now() };
    this.tell();
  }

  picture(key: string): Picture | null { const s = this.by.get(key)?.seen; return s ? pictureOf(s) : null; }

  /** Bring the page forward. */
  show(key: string): boolean {
    const id = this.by.get(key)?.page;
    if (!id) return false;
    void dispatch({ type: "activate", id, now: this.now() });
    mini.ui.openView({ view: "main" });
    return true;
  }
  close(): void { this.by.clear(); }

  private tell(): void { this.d.publish(fitLooks([...this.by.values()].flatMap((e) => (e.told ? [e.told] : [])))); }

  /** Whether the page has the new code: it took it in by itself since, or uses one of the files and was loaded again here. */
  private async took(k: Kept, files: readonly string[], still: () => boolean): Promise<boolean> {
    if (pages.peek()[k.id]?.wvId !== k.wvId) return false;
    const s = await lookAt(k.id, { do: "look", files });
    if (!s || !still()) return false;
    if (Math.max(s.hot, s.born) > k.at) return true;
    if (s.live || !s.uses) return !!s.overlay;
    // Not over something the person typed there.
    if ((await evalIn<unknown>(k.id, FORM_DIRTY_SCRIPT).catch(() => true)) === true || !still()) return false;
    await control(k.id, "reload");
    for (let waited = 0; waited < LOAD_MS && still(); waited += POLL_MS) {
      await this.sleep(POLL_MS);
      const n = await lookAt(k.id, { do: "look" });
      if (n && n.born > s.born && n.ready) return true;
    }
    return false;
  }

  private async errors(k: Kept): Promise<number> {
    const now = await lookAt(k.id, { do: "look" }), log = await wv.consoleLog(k.wvId, { levels: ["error"], limit: 500 }).catch(() => null);
    return saidSince(log?.entries ?? [], now ? Math.max(now.born, now.hot) : k.at, now?.overlay ?? null, new URL(k.url).origin).length;
  }
}
