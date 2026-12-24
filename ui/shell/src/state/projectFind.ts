// Finding a thing by the project it is in (labs.projects; docs/design/projects.md, "Finding"): "kitchen quote" is what matches "quote" in
// Kitchen, and which projects a thing found any other way is in. Pure: frame/palette/useInProjects.tsx draws it.
//
// It runs on every key, so nothing is worked out ahead for things nobody asks about: the words that name a project are looked for
// first, and only the things of a project that was named are read. What a name folds to is kept with the thing itself.
import type { CrossHit } from "./crossSearch";
import { thingKey, pageUrl, type Project, type ProjectItem } from "./projects";
import { pathOf } from "./projectSearch";
import { titleMatch } from "./rank";
import { domainOf } from "./sidebarModel";
import { meantWord, variantsOf, wordsIn } from "./words";
import type { WorkspaceTarget } from "./workspaceStepModel";

/** Projects shown at once, and the things of each when it is one or two. */
export const PROJECTS_SHOWN = 2, THINGS_SHOWN = 4, THINGS_OF_TWO = 3;
/** A beginning of a name is clear from this many letters on; scripts that write a word in one or two signs need fewer. */
const CLEAR = 3, CLEAR_DENSE = 2;
/** Ranked by name among at most this many of the latest matches, so a project where everything matches costs no more. */
const RANKED = 40;
/** A slip in the other words is looked for in at most this many projects. */
const SLIPS_IN = 3;

/** Words that say where or which, and are not what is looked for ("the quote from the kitchen project"). */
const LITTLE: ReadonlySet<string> = new Set(["a", "an", "the", "my", "of", "in", "on", "for", "from", "to", "at", "that", "project", "projects"]);
/** The same, only as the first word: "find kitchen quote". */
const ASKS: ReadonlySet<string> = new Set(["open", "find", "show"]);

/** What was found in one project. */
export interface InProject {
  project: Project;
  items: ProjectItem[];
  /** How many match in all. */
  total: number;
  /** Nothing but the project was named, so `items` are its latest things. */
  alone: boolean;
  /** Its whole name was typed. */
  exact: boolean;
  /** Found but for a slip in what was typed. */
  close: boolean;
}
export interface Finding { found: InProject[]; /** Things read for it: what a key costs. */ looked: number }
const NOTHING: Finding = { found: [], looked: 0 };

const nameWords = new WeakMap<Project, string[]>();
const wordsOfName = (p: Project): string[] => { let w = nameWords.get(p); if (!w) { w = wordsIn(p.name); nameWords.set(p, w); } return w; };
const hays = new WeakMap<ProjectItem, string>();
/** A thing's name, and for a page its site, as words with a space before each. */
function hayOf(i: ProjectItem): string {
  let h = hays.get(i);
  if (h === undefined) { h = ` ${wordsIn(`${i.title} ${i.kind === "tab" ? domainOf(i.url) : ""}`).join(" ")}`; hays.set(i, h); }
  return h;
}

const same = (typed: string, word: string): boolean => typed === word || variantsOf(typed).includes(word);
const clear = (typed: string): boolean => { const signs = [...typed]; return signs.length >= (signs.some((c) => c > "\u024f") ? CLEAR_DENSE : CLEAR); };

/** Which of the words typed (by their place) are the project's name: a whole word of it, or a clear start of it. Null when none is. */
function namedBy(typed: readonly string[], name: readonly string[]): { used: ReadonlySet<number>; exact: boolean } | null {
  const used = new Set<number>(), whole = new Set<number>();
  let sure = false, last = -2;
  typed.forEach((t, i) => {
    let at = name.findIndex((w, k) => !whole.has(k) && same(t, w));
    if (at >= 0) { whole.add(at); if (!LITTLE.has(t) && clear(t)) sure = true; }
    // The start of the name, or of its next word after one that was typed ("kitchen ren" for "Kitchen renovation").
    else if (clear(t)) { at = last === -2 ? 0 : last + 1; if (name[at]?.startsWith(t)) sure = true; else at = -1; }
    if (at < 0) return;
    used.add(i);
    last = at;
  });
  const exact = name.length > 0 && whole.size === name.length;
  return sure || exact ? { used, exact } : null;
}

/** What is left to look for in the project once its name is taken out. */
function restOf(typed: readonly string[], used: ReadonlySet<number>): string[] {
  const rest = typed.filter((_, i) => !used.has(i));
  if (rest[0] === typed[0] && ASKS.has(rest[0] ?? "")) rest.shift();
  return rest.filter((w) => !LITTLE.has(w));
}

/** A word as it is typed or written another way. One or two letters count only where a word starts. */
const wayIn = (w: string): ((hay: string) => boolean) => {
  const ways = [w, ...variantsOf(w)].map((v) => (v.length < CLEAR ? ` ${v}` : v));
  return (hay) => ways.some((v) => hay.includes(v));
};
const latest = (items: readonly ProjectItem[]): ProjectItem[] => [...items].sort((a, b) => b.addedAt - a.addedAt);

/** The things of a project that `rest` names, best named first and then latest. */
function matching(p: Project, rest: readonly string[]): ProjectItem[] {
  const ways = rest.map(wayIn);
  const hits = latest(p.items.filter((i) => { const hay = hayOf(i); return ways.every((has) => has(hay)); }));
  const words = rest.join(" ");
  const top = hits.slice(0, RANKED).map((i) => ({ i, n: titleMatch(words, i.title) })).sort((a, b) => b.n - a.n).map((x) => x.i);
  return [...top, ...hits.slice(RANKED)];
}
/** The same, with one slip a word forgiven. */
function nearly(p: Project, rest: readonly string[]): ProjectItem[] {
  return latest(p.items.filter((i) => {
    const hay = hayOf(i), words = new Map(hay.trim().split(" ").map((w) => [w, 1] as const));
    return rest.every((w) => wayIn(w)(hay) || meantWord(w, words) !== null);
  }));
}

/**
 * What the words find in `list` (the last opened first): the projects they name best, with what the other words name in each. A project
 * that takes in more of the words goes before one that shares its start ("kitchen sink tap" is Kitchen sink's tap, not Kitchen's "sink tap").
 * With `slips` off only what is typed right counts.
 */
export function findInProjects(list: readonly Project[], query: string, o: { current?: string; slips?: boolean } = {}): Finding {
  const typed = wordsIn(query);
  if (!typed.length || !list.length) return NOTHING;
  const name = (words: readonly string[]) => list.flatMap((project, at) => { const n = project.items.length ? namedBy(words, wordsOfName(project)) : null; return n ? [{ project, at, ...n }] : []; });
  let named = name(typed), words = typed, close = false;
  if (!named.length && o.slips !== false) {
    const known = new Map(list.flatMap((p) => wordsOfName(p).map((w) => [w, 1] as const)));
    words = typed.map((w) => meantWord(w, known) ?? w);
    if (words.some((w, i) => w !== typed[i])) { named = name(words); close = true; }
  }
  if (!named.length) return NOTHING;
  named.sort((a, b) => b.used.size - a.used.size || Number(b.exact) - Number(a.exact) || Number(b.project.id === o.current) - Number(a.project.id === o.current) || a.at - b.at);

  let looked = 0, first: (typeof named)[number] | undefined;
  const found: InProject[] = [];
  const gather = (things: (p: Project, rest: readonly string[]) => ProjectItem[], of: typeof named, slip: boolean) => {
    for (const n of of) {
      if (found.length >= PROJECTS_SHOWN) return;
      if (first && (n.used.size < first.used.size || (found[0]?.alone && first.exact && !n.exact))) return;
      const rest = restOf(words, n.used), alone = !rest.length;
      const items = alone ? latest(n.project.items) : things(n.project, rest);
      looked += n.project.items.length;
      if (!items.length) continue;
      first ??= n;
      found.push({ project: n.project, items, total: items.length, alone, exact: n.exact, close: slip });
    }
  };
  gather(matching, named, close);
  if (!found.length && o.slips !== false) gather(nearly, named.slice(0, SLIPS_IN), true);
  const max = found.length > 1 ? THINGS_OF_TWO : THINGS_SHOWN;
  return { found: found.map((f) => ({ ...f, items: f.items.slice(0, max) })), looked };
}

// ---------------------------------------------------------------- which project a thing is in

/** What a thing is known by: its app's own id, a page's address, a file's path. */
export interface Known { appId: string; id?: string; url?: string; path?: string }
export function keysOf(k: Known): string[] {
  const url = pageUrl(k.url);
  return [...(k.id ? [`id ${thingKey({ appId: k.appId, id: k.id })}`] : []), ...(url ? [`url ${url}`] : []), ...(k.path ? [`path ${k.path}`] : [])];
}
/** Its address was cleaned when it was kept, and is not again: this is read for every thing of every project. */
export const itemKeys = (i: ProjectItem): string[] => {
  const path = pathOf(i);
  return [`id ${thingKey(i)}`, ...(i.kind === "tab" && i.url ? [`url ${i.url}`] : []), ...(path ? [`path ${path}`] : [])];
};

const FILES: ReadonlySet<string> = new Set(["file", "document", "recent", "folder"]);
/** What a found thing is known by. A file is the same one whichever app found it. */
export const hitKeys = (h: Pick<CrossHit, "appId" | "kind" | "ref" | "url">): string[] =>
  keysOf(FILES.has(h.kind) ? { appId: h.appId, path: h.ref?.replace(/\/$/, "") } : { appId: h.appId, id: h.ref, url: h.url });

/** The projects each thing is in, in the order of the list it was made from. */
export type Whereabouts = ReadonlyMap<string, readonly Project[]>;
export function whereabouts(list: readonly Project[]): Whereabouts {
  const out = new Map<string, Project[]>();
  for (const p of list) for (const i of p.items) for (const k of itemKeys(i)) {
    const l = out.get(k);
    if (!l) out.set(k, [p]); else if (l[l.length - 1] !== p) l.push(p);
  }
  return out;
}

export interface InWhich { project: Project; /** Other projects that have it too. */ more: number }
/** The project to say for a thing in several: the one the window is in, else the one opened last. */
export function inWhich(all: Whereabouts, keys: readonly string[], current?: string): InWhich | null {
  const has = [...new Set(keys.flatMap((k) => all.get(k) ?? []))];
  const last = has.reduce<Project | undefined>((a, p) => (a && a.openedAt >= p.openedAt ? a : p), undefined);
  const project = has.find((p) => p.id === current) ?? last;
  return project ? { project, more: has.length - 1 } : null;
}
/** For a screen reader: "in Kitchen", "in Kitchen and 1 other project". */
export const inWords = (w: InWhich): string => `in ${w.project.name}${w.more ? ` and ${w.more} other ${w.more === 1 ? "project" : "projects"}` : ""}`;

// ---------------------------------------------------------------- in another workspace (state/projectsElsewhere.ts looks)

export interface Elsewhere extends WorkspaceTarget {
  hit: InProject;
  /**
   * The project may be named here. A team's or a client's window is the one that gets shared, so nothing kept in a workspace that is not of
   * the same organisation is named in it: the row says only which workspace, which the shell lists by name anyway.
   */
  named: boolean;
}
const things = (n: number) => (n === 1 ? "1 thing" : `${n} things`);
/** The row's two lines. */
export const elsewhereWords = (e: Elsewhere): { title: string; sub: string } =>
  !e.named ? { title: `In your workspace ${e.label}`, sub: "A project there matches" }
    : { title: `${e.hit.project.name} is in ${e.label}`, sub: e.hit.alone ? `A project with ${things(e.hit.total)}` : `${things(e.hit.total)} ${e.hit.total === 1 ? "matches" : "match"}` };
