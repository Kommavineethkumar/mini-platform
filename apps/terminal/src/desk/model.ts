// A project keeps its terminals (Labs: `labs.projectdesk`; docs/design/projects.md, "Its files and terminals"). Pure: no DOM, no SDK.
// There is one list of tabs, kept whole in `layout/v1`. A desk is what of it shows: the tabs of the project the person is in, or, outside
// projects and with the switch off, all of them. A tab is in a project because it carries the project's id (it was opened there, or kept
// there from its menu), or because one of its sessions was put there by hand in Mini's sidebar. Nothing is closed or stopped by any of it.
import { deskProjectOf, type DeskProject, type ProjectDesk } from "@mini/kit/src/projectDesk";
import { moveTab, panes, tabOf, type Tab } from "../layout";
import { rowState, subline, type SessionView } from "../sessions";

export const byHand = (t: Tab, p: DeskProject): boolean => panes(t.layout).some((id) => p.ids.has(id));
export const inProject = (t: Tab, p: DeskProject): boolean => t.project === p.id || byHand(t, p);

/** Reorder among the tabs that show: they change places with each other, and every hidden tab stays at the place it has. */
export function moveShown(all: Tab[], shown: readonly Tab[], from: number, to: number): Tab[] {
  if (shown.length === all.length) return moveTab(all, from, to);
  const order = moveTab([...shown], from, to), there = new Set(shown);
  let i = 0;
  return all.map((t) => (there.has(t) ? (order[i++] ?? t) : t));
}

/** Which tab stood in front in each project, as stored: project id to tab key. An older version does not look at it. */
export function readFronts(raw: unknown): [string, string][] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw).slice(0, 200).filter((e): e is [string, string] => e[0].length > 0 && e[0].length <= 200 && typeof e[1] === "string");
}

/** The key of everything outside projects among the fronts: no project has it. */
const ALL = "";

export class Desk {
  word: ProjectDesk | null = null;
  /** The tab in front on each desk, by project id. */
  private fronts = new Map<string, string>();
  /** The desk the last drawing showed. */
  drawn = ALL;

  /** `workspace`: the one this view is in. A view that waits behind another workspace hears that one's projects, and keeps to its own. */
  constructor(first: ProjectDesk | null = null, private workspace: () => string | undefined = () => undefined) {
    this.hear(first);
    this.drawn = this.key;
  }
  /** What the shell said. False when it changes nothing here. */
  hear(d: ProjectDesk | null): boolean {
    const ws = this.workspace();
    if (d === this.word || (d && ws && d.workspace !== ws)) return false;
    this.word = d;
    return true;
  }
  get here(): DeskProject | null { return this.word?.here ?? null; }
  get key(): string { return this.here?.id ?? ALL; }

  /** The tabs this desk shows, in their order. The list itself outside projects. */
  shown(tabs: Tab[]): Tab[] {
    const p = this.here;
    return p ? tabs.filter((t) => inProject(t, p)) : tabs;
  }
  elsewhere(tabs: Tab[]): Tab[] {
    const p = this.here;
    return p ? tabs.filter((t) => !inProject(t, p)) : [];
  }
  shows(t: Tab): boolean { return !this.here || inProject(t, this.here); }
  known(id: string | undefined): DeskProject | null { return (id && this.word?.projects.find((p) => p.id === id)) || null; }
  /** Every project a tab is in: where the person put it by hand first, then the one it carries. None that is gone, or while the switch is off. */
  homes(t: Tab): DeskProject[] {
    const hand = this.word?.projects.filter((p) => byHand(t, p)) ?? [], own = this.known(t.project);
    return own && !hand.includes(own) ? [...hand, own] : hand;
  }
  /** The one to go to for it: the one the person is in when it shows there. */
  home(t: Tab): DeskProject | null {
    if (this.here && this.shows(t)) return this.here;
    return panes(t.layout).map((id) => deskProjectOf(this.word, id)).find(Boolean) ?? this.known(t.project);
  }

  /**
   * The tab in front after a change: the one asked for when it shows here, else the one that was in front, else the first that shows.
   * One asked for that does not show here waits in front on its own desk.
   */
  front(tabs: Tab[], asked: string | null, was: string | null): string | null {
    const shown = this.shown(tabs), at = (key: string | null) => shown.find((t) => t.key === key)?.key;
    const away = at(asked) ? undefined : tabs.find((t) => t.key === asked);
    if (away) this.fronts.set(this.home(away)?.id ?? ALL, away.key);
    const key = at(asked) ?? (away && at(was)) ?? shown[0]?.key ?? null;
    if (key) this.fronts.set(this.key, key);
    return key;
  }
  /** The tab in front on a desk just come to: the one that was in front there, else the one the person is looking at when it shows there too. */
  turn(tabs: Tab[], active: string | null): string | null {
    const shown = this.shown(tabs), at = (key: string | null | undefined) => shown.find((t) => t.key === key)?.key;
    return at(this.fronts.get(this.key)) ?? at(active) ?? shown[0]?.key ?? null;
  }
  /** What takes the place in front of a tab that went from this desk: the one after it, or the last. */
  after(before: Tab[], next: Tab[], key: string | null): string | null {
    const i = this.shown(before).findIndex((t) => t.key === key), left = this.shown(next);
    return left[Math.min(Math.max(i, 0), left.length - 1)]?.key ?? null;
  }

  /** What was stored, once read. `active` is the front outside projects, which is what an older version opens with. Answers the tab in front now. */
  load(tabs: Tab[], active: string | null, fronts: unknown): string | null {
    this.fronts = new Map(readFronts(fronts));
    if (active) this.fronts.set(ALL, active);
    return this.here ? this.turn(tabs, active) : active;
  }
  /** What to store of the fronts, beside the whole list of tabs. */
  kept(tabs: Tab[], active: string | null): { active: string | null; fronts?: Record<string, string> } {
    const there = new Set(tabs.map((t) => t.key)), all = this.fronts.get(ALL);
    const own = [...this.fronts].filter(([id, key]) => id !== ALL && there.has(key));
    return { active: this.here && all && there.has(all) ? all : active, ...(own.length ? { fronts: Object.fromEntries(own) } : {}) };
  }

  /** The tab with the project it is in written on it, for when the sessions that say so are gone. */
  signed(t: Tab): Tab {
    const p = this.home(t);
    return p && t.project !== p.id ? { ...t, project: p.id } : t;
  }
  /** After a session went or was replaced: a tab that was in a project by that one alone goes on being in it. */
  stay(tabs: Tab[], before: readonly Tab[]): Tab[] {
    if (!this.word) return tabs;
    return tabs.map((t) => {
      const was = before.find((x) => x.key === t.key), p = was && was !== t ? this.home(was) : null;
      return !p || inProject(t, p) || (this.here !== p && this.known(t.project)) ? t : { ...t, project: p.id };
    });
  }
  /** The project a new session will be of: `into` is the tab it goes in, none for a new one, and `from` the project it is asked for in (`took`). */
  takes(into: Tab | undefined, from: DeskProject | null): DeskProject | null {
    const own = into ? this.known(into.project) : null;
    return own && into && (!from || inProject(into, from)) ? own : from;
  }
  /** The tab that took a new session in. `from`: the project the person was in when they asked for it: a new tab is of that one, and a tab they split there stays there. */
  took(tabs: Tab[], id: string, from: DeskProject | null, before: readonly Tab[]): Tab[] {
    const t = tabOf(tabs, id);
    if (!t || !from) return this.stay(tabs, before);
    return this.known(t.project) && inProject(t, from) ? tabs : tabs.map((x) => (x === t ? { ...x, project: from.id } : x));
  }
}

// ------------------------------------------------------------------ what the terminals elsewhere are doing

export type Doing = "waiting" | "failed" | "busy" | "idle" | "ended";
const URGENT: readonly Doing[] = ["waiting", "failed", "busy", "idle", "ended"];
const rank = (d: Doing): number => URGENT.indexOf(d);

/** What a session is doing, as its dot in the list says it; a program in front counts as running also where the shell does not say so. */
const doingOf = (v: SessionView): Doing => (v.fg && !v.agent && !v.ended ? "busy" : rowState(v));
/** What a tab is doing: its most urgent session, and that one in words. A tab whose shells stopped with Mini has none. */
export function doing(t: Tab, sessions: readonly SessionView[]): { state: Doing; words: string } {
  const ids = panes(t.layout);
  let best: { state: Doing; words: string } | null = null;
  for (const [i, id] of ids.entries()) {
    const v = sessions.find((s) => s.id === id);
    if (v && (!best || rank(doingOf(v)) < rank(best.state))) best = { state: doingOf(v), words: subline(v, false, ids.length > 1 ? i + 1 : undefined) };
  }
  return best ?? { state: "ended", words: "Session ended" };
}

export const byUrgency = <T extends { state: Doing }>(list: readonly T[]): T[] => [...list].sort((a, b) => rank(a.state) - rank(b.state));

/** "1 needs you", "1 failed", "2 running": the most urgent first, and nothing of what is idle or ended. */
export function newsOf(states: readonly Doing[]): { state: Doing; text: string }[] {
  return URGENT.slice(0, 3).flatMap((state) => {
    const n = states.filter((s) => s === state).length;
    return n ? [{ state, text: `${n} ${state === "waiting" ? (n === 1 ? "needs you" : "need you") : state === "failed" ? "failed" : "running"}` }] : [];
  });
}
/** What Terminal has open somewhere, for the menu of projects: "2 terminals", "1 terminal, 1 running", "". */
export const openWords = (states: readonly Doing[]): string =>
  states.length ? [`${states.length} ${states.length === 1 ? "terminal" : "terminals"}`, newsOf(states)[0]?.text].filter(Boolean).join(", ") : "";
