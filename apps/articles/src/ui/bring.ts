// Following many sites at once, quietly: a few at a time while the person goes on reading. A site that does not answer is passed over
// and named at the end with its reason, and the whole of it can be taken back.
import { isMiniError } from "@mini/sdk";
import { useEffect, useReducer } from "preact/hooks";
import { call, explain, noConnection } from "../api";
import type { ListedSite } from "../core/siteList";
import { NOTHING_FOLLOWED } from "../core/followed";
import { folderTopics } from "./topics/keep";
import type { Store } from "./store";
import { plural } from "./words";

export interface Missed { site: ListedSite; why: string }
export interface Bring {
  state: "running" | "done" | "undoing";
  done: number;
  of: number;
  /** The ids of the sites this brought: what Undo takes back. */
  made: string[];
  /** Sites that turned out to be followed already, at another spelling of their address. */
  had: number;
  missed: Missed[];
  /** The person pressed Stop: this many were not asked. */
  left?: number;
  /** Their folders came along as topics; "some": there was no room for all of them. */
  topics?: "all" | "some";
}

/** Room is left for the person's own reading, which goes through the same worker. */
const AT_ONCE = 3;
const OFFLINE = "There is no connection right now";
/** What is wrong with Mini or its permissions, not with one site: asking the others would only say it again. */
const FOR_ALL = new Set(["capability_not_granted", "capability_not_declared", "denied_by_rule", "forbidden", "unauthenticated"]);

/** Why one site was not followed, in a list of such sites. */
const reason = (e: unknown): string => { const w = explain(e); return (w.endsWith(NOTHING_FOLLOWED) ? w.slice(0, -NOTHING_FOLLOWED.length) : w).replace(/\.$/, ""); };

/** Runs `job` over `items`, a few at once, until there are none left or `stop` says so. Answers those not begun. */
async function each<T>(items: readonly T[], job: (it: T) => Promise<void>, stop: () => boolean): Promise<T[]> {
  const queue = [...items];
  const work = async () => { while (queue.length && !stop()) await job(queue.shift() as T); };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, work));
  return queue;
}

export class Bringer {
  now: Bring | null = null;
  private stopped = false;
  /** Takes the topics back that came with the sites. */
  private topicsBack: (() => Promise<void>)[] = [];
  private readonly heard = new Set<() => void>();
  constructor(private readonly store: Store) {}

  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }
  private set(now: Bring | null): void { this.now = now; for (const f of this.heard) f(); }
  private edit(patch: (b: Bring) => Partial<Bring>): void { if (this.now) this.set({ ...this.now, ...patch(this.now) }); }

  get busy(): boolean { return this.now?.state === "running" || this.now?.state === "undoing"; }

  /** `again`: the ones that were missed, asked once more; what was brought before stays part of the same Undo. */
  async start(sites: readonly ListedSite[], again = false): Promise<void> {
    if (this.busy || !sites.length) return;
    const before = again ? this.now : null;
    this.stopped = false;
    if (!again) this.topicsBack = [];
    const folders: { id: string; folders: string[] }[] = [];
    this.set({ state: "running", done: 0, of: sites.length, made: before?.made ?? [], had: before?.had ?? 0, missed: [], ...(before?.topics ? { topics: before.topics } : {}) });
    this.store.say(`Following ${plural(sites.length, "site")}`);
    let forAll: string | undefined;
    const miss = (site: ListedSite, why: string) => this.edit((b) => ({ done: b.done + 1, missed: [...b.missed, { site, why }] }));
    const left = await each(sites, async (site) => {
      if (forAll !== undefined) { miss(site, forAll); return; }
      if (noConnection()) { miss(site, OFFLINE); return; }
      try {
        const { feed, title, home } = site;
        const r = await call("articles.site.follow.v1", { feed, ...(title ? { title } : {}), ...(home ? { home } : {}), quiet: true });
        // Only a site that was not followed before comes with a way to undo it.
        const made = r.undo !== undefined;
        this.edit((b) => ({ done: b.done + 1, ...(made ? { made: [...b.made, r.site.id] } : { had: b.had + 1 }) }));
        if (made && site.folder) folders.push({ id: r.site.id, folders: [site.folder, ...(site.also ?? [])] });
        if (made) this.store.set({ sites: [...this.store.state.sites.filter((s) => s.id !== r.site.id), r.site] });
      } catch (e) {
        if (noConnection(e)) { miss(site, OFFLINE); return; }
        if (isMiniError(e) && FOR_ALL.has(e.code)) forAll = reason(e);
        miss(site, reason(e));
      }
    }, () => this.stopped);
    await this.store.renew();
    if (folders.length) {
      try {
        const came = await folderTopics(this.store, folders);
        if (came) { this.topicsBack.push(came.back); this.edit((b) => ({ topics: came.full || b.topics === "some" ? "some" : "all" })); }
      } catch (e) { this.store.failed("The sites are here, but their folders could not be made topics.", e); }
    }
    this.edit(() => ({ state: "done", ...(left.length ? { left: left.length } : {}) }));
  }
  stop(): void { this.stopped = true; }
  clear(): void { if (!this.busy) this.set(null); }

  async undo(): Promise<void> {
    const made = this.now?.made ?? [];
    if (this.busy || !made.length) return;
    this.edit(() => ({ state: "undoing" }));
    const kept: string[] = [];
    let last: unknown;
    await each(made, async (id) => { try { await call("articles.site.unfollow.v1", { id }); } catch (e) { kept.push(id); last = e; } }, () => false);
    await this.store.renew();
    // Sites that could not be unfollowed keep their topics.
    if (!kept.length) { try { for (const back of this.topicsBack.splice(0).reverse()) await back(); } catch (e) { this.store.failed("The topics that came with them are still here.", e); } }
    if (kept.length) { this.edit(() => ({ state: "done", made: kept })); this.store.failed(`Could not unfollow ${plural(kept.length, "site")}.`, last); return; }
    this.set(null);
    this.store.toast({ text: made.length === 1 ? "You no longer follow the site you brought." : `You no longer follow the ${made.length} sites you brought.` });
  }
}

export function useBringer(bringer: Bringer): Bring | null {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => bringer.listen(() => again(0)), [bringer]);
  return bringer.now;
}

/** What came of it, in a sentence or two. */
export function bringWords(b: Bring): string {
  const n = b.made.length, all = n + b.had + b.missed.length;
  const parts = [
    n ? `You follow ${plural(n, "more site")} now.` : b.missed.length && !b.had && !b.left ? (all === 1 ? "The site could not be followed." : `None of the ${all} sites could be followed.`) : "You follow no more sites than before.",
    b.topics === "all" ? "Their folders are topics now." : b.topics ? "Their folders are topics now, as many as there is room for." : "",
    b.had ? `You followed ${b.had} of them already.` : "",
    b.missed.length && (n || b.had || b.left) ? `${b.missed.length} could not be followed.` : "",
    b.left ? `You stopped before the last ${b.left}.` : "",
  ];
  return parts.filter(Boolean).join(" ");
}
