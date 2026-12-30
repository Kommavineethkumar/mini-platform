// The arrangement of the tabs in storage, shared by every Terminal on screen. Each of them has tabs of its own over the same
// sessions, so what is stored is never one's whole arrangement over another's: only what changed here since the last time is put
// onto what is stored now. A name, a split or a colour given in the other Terminal is still there when Mini opens again.
import type { LastRun } from "./keptRun";
import { closePane, moveTab, newTabKey, pane, panes, type Place, readPlaces, readTabs, type Tab } from "./layout";

export interface Arranged { tabs: Tab[]; active: string | null; fronts?: Record<string, string>; schemes: Record<string, unknown>; places: Record<string, Place>; runs: Record<string, LastRun> }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Storage may give the keys of an object back in another order. */
const ordered = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "";
const idsOf = (tabs: readonly Tab[]): Set<string> => new Set(tabs.flatMap((t) => panes(t.layout)));

/** What changed here (`was` to `mine`) put onto `theirs`, what is stored now. */
export function mergeLayout(was: Arranged, mine: Arranged, theirs: Arranged): Arranged {
  const before = new Map(was.tabs.map((t) => [t.key, t])), here = idsOf(mine.tabs), own = new Set(mine.tabs.map((t) => t.key));
  /** Two Terminals give the tab of one session a key each. */
  const keys = new Map<string, string>();
  let tabs = theirs.tabs;
  /** `m` as it is stored: under its key, or where its panes stand now. That may be in another tab of this Terminal only while its own panes are as they were. */
  const find = (m: Tab, still: boolean): Tab | undefined => { const ids = panes(m.layout); return tabs.find((t) => t.key === m.key) ?? tabs.find((t) => (still || !own.has(t.key)) && panes(t.layout).some((id) => ids.includes(id))); };
  /** A tab that came by itself, for a session begun elsewhere, says nothing yet about how the person wants it. */
  const plain = (m: Tab): boolean => !m.name && !m.project && m.layout.kind === "pane";
  for (const [i, m] of mine.tabs.entries()) {
    const w = before.get(m.key), t = find(m, !!w && same(w.layout, m.layout));
    if (!t) {
      // Closed there, or put beside another one.
      if (w ? same(w, m) : plain(m) && idsOf(tabs).has(m.focus)) continue;
      for (const id of panes(m.layout)) tabs = closePane(tabs, id);
      const beside = mine.tabs.slice(0, i).reverse().map((x) => tabs.findIndex((y) => y.key === (keys.get(x.key) ?? x.key))).find((k) => k >= 0);
      const at = beside === undefined ? (i ? tabs.length : 0) : beside + 1;
      tabs = [...tabs.slice(0, at), m, ...tabs.slice(at)];
      continue;
    }
    keys.set(m.key, t.key);
    if (w ? same(w, m) : plain(m)) continue;
    const next: Tab = { ...t }, from: Partial<Tab> = w ?? { name: "" };
    for (const k of ["name", "broadcast", "project"] as const) if ((m[k] || undefined) !== (from[k] || undefined)) { if (m[k]) Object.assign(next, { [k]: m[k] }); else if (k === "name") next.name = ""; else delete next[k]; }
    if (w ? !same(m.layout, w.layout) : m.layout.kind === "split") {
      next.layout = m.layout;
      // A pane that was put in here is in no other tab any more.
      for (const id of panes(m.layout)) if (!panes(t.layout).includes(id)) tabs = closePane(tabs, id);
    }
    if (panes(next.layout).includes(m.focus)) next.focus = m.focus; else if (!panes(next.layout).includes(next.focus)) next.focus = panes(next.layout)[0]!;
    tabs = tabs.map((x) => (x.key === t.key ? next : x));
  }
  const closed = [...idsOf(was.tabs)].filter((id) => !here.has(id)), had = idsOf(theirs.tabs);
  for (const id of closed) tabs = closePane(tabs, id);
  // A pane that stood beside one that was put elsewhere here has a tab again.
  for (const id of had) {
    const left = idsOf(tabs), m = mine.tabs.find((t) => panes(t.layout).includes(id));
    if (!left.has(id) && !closed.includes(id)) tabs = [...tabs, m && !tabs.some((t) => t.key === m.key) && !panes(m.layout).some((p) => left.has(p)) ? m : { key: newTabKey(), name: "", layout: pane(id), focus: id }];
  }
  const line = (list: readonly Tab[], other: ReadonlySet<string>): string[] => list.map((t) => t.key).filter((k) => other.has(k)), now = new Set(mine.tabs.map((t) => t.key));
  if (!same(line(was.tabs, now), line(mine.tabs, new Set(before.keys())))) {
    const want = [...new Set(mine.tabs.map((t) => keys.get(t.key) ?? t.key))].filter((k) => tabs.some((t) => t.key === k));
    want.forEach((k, i) => { tabs = moveTab(tabs, tabs.findIndex((t) => t.key === k), i); });
  }
  const there = new Set(tabs.map((t) => t.key)), ids = idsOf(tabs), key = (k: string): string => { const to = keys.get(k) ?? k, focus = mine.tabs.find((t) => t.key === k)?.focus; return there.has(to) ? to : tabs.find((t) => panes(t.layout).includes(focus ?? ""))?.key ?? to; };
  const each = <T>(a: Record<string, T>, m: Record<string, T>, t: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const id of ids) {
      const has = (o: Record<string, T>): T | undefined => (Object.hasOwn(o, id) ? o[id] : undefined), v = here.has(id) && !(has(a) === undefined && has(m) === undefined) && !same(has(a), has(m)) ? has(m) : has(t);
      if (v !== undefined && id !== "__proto__") out[id] = v;
    }
    return out;
  };
  const fronts = Object.fromEntries(Object.entries({ ...theirs.fronts, ...mine.fronts }).map(([id, k]) => [id, key(k)] as const).filter(([, k]) => there.has(k))), active = mine.active && key(mine.active);
  return {
    tabs, active: [active, theirs.active].find((k) => k && there.has(k)) ?? tabs[0]?.key ?? null, ...(Object.keys(fronts).length ? { fronts } : {}),
    schemes: each(was.schemes, mine.schemes, theirs.schemes), places: each(was.places, mine.places, theirs.places), runs: each(was.runs, mine.runs, theirs.runs),
  };
}

export interface LayoutStore { get(key: string): Promise<unknown>; set(key: string, v: unknown): Promise<unknown>; compareExchange?(key: string, expected: unknown, next: unknown): Promise<boolean | undefined> }
const NONE: Arranged = { tabs: [], active: null, schemes: {}, places: {}, runs: {} };
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export class KeptLayout {
  /** As this Terminal had it when it last read or wrote it. */
  private was: Arranged | null = null;
  /** What was stored then, or what another Terminal stored since. */
  private stored: unknown;
  /** What is stored is this Terminal's own arrangement and nothing else, so far as it knows: then its whole arrangement goes over it. */
  private alone = false;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly kv: LayoutStore, private readonly key: string, private readonly runsOf: (raw: unknown) => Record<string, LastRun>) {}

  private readAs(raw: unknown): Arranged {
    const o = record(raw), fronts = Object.fromEntries(Object.entries(record(o.fronts)).filter((e): e is [string, string] => typeof e[1] === "string"));
    return { tabs: readTabs(o.tabs), active: typeof o.active === "string" ? o.active : null, ...(Object.keys(fronts).length ? { fronts } : {}), schemes: record(o.schemes), places: readPlaces(o.places), runs: this.runsOf(o.runs) };
  }
  /** What Terminal opened with. */
  loaded(raw: unknown): void { this.stored = raw; this.was = this.readAs(raw); this.alone = true; }
  /** Storage says that it was written, by this Terminal or another one. Known before the page goes, when there is no time left to ask. */
  heard(): void { this.queue = this.queue.then(async () => { if (this.was) this.take(await this.kv.get(this.key)); }).catch(() => { /* asked again with the next change */ }); }
  private take(raw: unknown): void { if (ordered(raw) !== ordered(this.stored)) { this.stored = raw; this.alone = false; } }
  private next(mine: Arranged): Arranged { return this.alone ? mine : mergeLayout(this.was ?? NONE, mine, this.readAs(this.stored)); }

  /** `closing`: the page is going, so what is known of the store has to do. */
  save(mine: Arranged, closing = false): Promise<void> {
    const kept = structuredClone(mine);
    const wrote = (next: Arranged): void => { this.stored = next; this.was = kept; };
    if (closing) { const next = this.next(kept); wrote(next); return this.kv.set(this.key, next).then(() => {}, () => {}); }
    const work = this.queue.then(async () => {
      for (let tries = 0; ; tries++) {
        const raw = await this.kv.get(this.key);
        this.take(raw);
        const next = this.next(kept), swapped = tries < 4 ? await this.kv.compareExchange?.(this.key, raw, next) : undefined;
        if (swapped === false) continue;
        if (swapped === undefined) await this.kv.set(this.key, next);
        wrote(next);
        return;
      }
    }).catch(() => { /* not remembered: the next change says it again */ });
    this.queue = work;
    return work;
  }
}
