// Listening to a page while it is used (docs/design/website-apis.md, "Learning"): the recorder is put into the page, and again into every
// page the tab goes to on the same site, and what it noted becomes calls to choose. One listener for a tab, for the person's panel
// (../websiteApi.ts) and for the Agent in its own tab (learnActions.ts). Nothing here is stored.
import { candidates, type Candidate, type Noted, type SeenForm } from "./core/learn";
import { newKey, recorder } from "./core/pageScript";

/** Run an expression in the page. Throws or answers null while a page is on its way. */
export type RunIn = (script: string) => Promise<unknown>;
interface Took { url: string; title: string; more: boolean; calls: Noted[] }
interface Doc { url: string; title: string; calls: Noted[]; forms: SeenForm[] }
export interface Heard { url: string; title: string; origin: string; calls: readonly Candidate[] }

const CALLS_MAX = 400, DOCS_MAX = 12;
const originOf = (u: string): string => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : ""; } catch { return ""; } };
const isTook = (v: unknown): v is Took => !!v && typeof v === "object" && typeof (v as Took).url === "string" && Array.isArray((v as Took).calls);

export class Listener {
  private readonly key = newKey();
  private docs: Doc[] = [];
  private busy = false;
  private ticks = 0;
  private stopped = false;
  /** `tracker`: a host known for ads or for counting visitors, for the page of that host. `may`: whether Mini may listen at an address, asked before anything is put into it. */
  constructor(private readonly run: RunIn, private readonly tracker: (pageHost: string) => (host: string) => boolean, private readonly may: (url: string) => Promise<boolean> | boolean = () => true) {}

  /** Ask the page once. Answers whether it could be asked. */
  async listen(): Promise<boolean> {
    if (this.busy) return true;
    this.busy = true;
    try {
      const at = await this.run("location.href").catch(() => null);
      if (typeof at !== "string" || !originOf(at) || !(await this.may(at)) || this.stopped) return false;
      const on = await this.run(recorder.on(this.key)).catch(() => null);
      if (on !== "new" && on !== "on") return false;
      if (on === "new") await this.run(recorder.again(this.key, { hosts: [], skip: [], max: 20 })).catch(() => null);
      let doc = on === "new" ? undefined : this.docs[this.docs.length - 1], got = 0;
      for (let i = 0; i < 6; i++) {
        const t = await this.run(recorder.take(this.key)).catch(() => null);
        if (!isTook(t)) return i > 0;
        const origin = originOf(t.url);
        if (!origin) return false;
        // Another site is another API: what was heard on the one before belongs to it.
        if (this.docs.length && originOf(this.docs[0]?.url as string) !== origin) { this.docs = []; doc = undefined; }
        if (!doc) { doc = { url: t.url, title: t.title, calls: [], forms: [] }; this.docs = [...this.docs.slice(1 - DOCS_MAX), doc]; }
        doc.url = t.url; doc.title = t.title; doc.calls = [...doc.calls, ...t.calls].slice(-CALLS_MAX); got += t.calls.length;
        if (!t.more) break;
      }
      // What can be sent with a form changes little: when something happened, and now and then.
      if (got || on === "new" || this.ticks++ % 4 === 0) {
        const forms = await this.run(recorder.forms(this.key)).catch(() => null);
        if (doc && Array.isArray(forms)) doc.forms = forms.filter((f): f is SeenForm => !!f);
      }
      return true;
    } finally { this.busy = false; }
  }

  /** The calls to choose from so far. A call heard on a later page takes the place of the same one from before. */
  heard(): Heard | null {
    const last = this.docs[this.docs.length - 1];
    if (!last) return null;
    const by = new Map<string, Candidate>();
    for (const d of this.docs) for (const c of candidates({ url: d.url, title: d.title, calls: d.calls, forms: d.forms, tracker: this.tracker(new URL(d.url).host) })) { const had = by.get(c.key); if (!had || !c.cannot || had.cannot) by.set(c.key, c); }
    const names = new Set<string>();
    const calls = [...by.values()].sort((a, b) => b.score - a.score || b.at - a.at).map((c) => {
      let name = c.call.name;
      for (let i = 2; names.has(name); i++) name = `${c.call.name}_${i}`;
      names.add(name);
      return name === c.call.name ? c : { ...c, call: { ...c.call, name } };
    });
    return { url: last.url, title: last.title, origin: originOf(last.url), calls };
  }

  /** The page forgets what was noted, for good: a listen that is on its way puts nothing into it any more. */
  async stop(): Promise<void> { this.stopped = true; await this.run(recorder.off(this.key)).catch(() => null); this.docs = []; }
}
