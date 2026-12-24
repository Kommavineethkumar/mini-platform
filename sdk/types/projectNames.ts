// What the Agent may see of the person's projects by itself (Labs: Projects, core setting `labs.projects`; docs/design/projects.md, "What
// the Agent sees"): the names of the projects and of the things in them, with the app and kind of each. Never an address, an id, a path, what
// a project is for, its environment or what is inside a thing. The Agent's view asks the shell each time; nothing is told ahead. Pure.

/** The Agent's view asks: `{id, project?, workspace?}`, with the workspace its chat runs in. Without a project, for the list of them. */
export const NAMES_ASKED = "project.names";
/** The shell says whether there is something to ask for: `{on}`. */
export const NAMES_LAB = "labs.projects";
/** The shell's answer: `{re, answer}`. */
export const NAMES_TOLD = "labs.projects.names";
export const NAMES_MAX = { projects: 60, things: 200, name: 120 } as const;

export interface NamedProject { name: string; things: number; /** The sidebar shows it now. */ current?: true; /** A project of the person's team. */ team?: true }
export interface NamedThing { name: string; app: string; kind: string }
export type NamesProblem = "hidden" | "none" | "elsewhere";
export type NamesAnswer =
  | { projects: NamedProject[]; more?: number }
  | { project: string; things: NamedThing[]; more?: number }
  /** hidden: someone else may be looking. none: no project has that name. elsewhere: the window is in another workspace than the asking chat. */
  | { problem: NamesProblem };

/** One line of plain words: no control or direction marks, cut to `max`. */
export function plainName(v: unknown, max: number = NAMES_MAX.name): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is taken out here.
  const t = (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);

/** What came from the shell, with only the fields above kept; null when it does not read. */
export function parseNamesAnswer(v: unknown): NamesAnswer | null {
  const o = rec(v);
  if (!o) return null;
  if (o.problem === "hidden" || o.problem === "none" || o.problem === "elsewhere") return { problem: o.problem };
  const more = count(o.more) ? { more: count(o.more) } : {};
  if (Array.isArray(o.projects)) {
    return { projects: o.projects.slice(0, NAMES_MAX.projects).flatMap((x) => { const p = rec(x), name = plainName(p?.name); return p && name ? [{ name, things: count(p.things), ...(p.current === true ? { current: true as const } : {}), ...(p.team === true ? { team: true as const } : {}) }] : []; }), ...more };
  }
  const project = plainName(o.project);
  if (!project || !Array.isArray(o.things)) return null;
  return { project, things: o.things.slice(0, NAMES_MAX.things).flatMap((x) => { const t = rec(x), name = plainName(t?.name); return t && name ? [{ name, app: plainName(t.app, 60), kind: plainName(t.kind, 20) }] : []; }), ...more };
}

// ---- one project asking another. The person says yes once for the two of them; then a chat in either may ask the other.

/** The Agent's view asks, for the chat `chat`: `{id, chat, project, workspace?, allow?}`. `allow` only after the person pressed Allow. */
export const PAIR_ASKED = "project.ask";
/** The shell's answer: `{re, answer}`. */
export const PAIR_TOLD = "labs.projects.ask";
/** What the asked project answers from: the person's own words about it and the names in it. No address, id, path, variable or command. */
export interface ProjectBriefing { about?: string; guide?: string; things: NamedThing[]; more?: number }
export type PairAnswer =
  | { from: string; to: string; allowed: false }
  | { from: string; to: string; allowed: true; brief: ProjectBriefing }
  /** loose: the chat is in no project. same: it is in the one it asks. */
  | { problem: NamesProblem | "loose" | "same" };

const words = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");
export function parsePairAnswer(v: unknown): PairAnswer | null {
  const o = rec(v);
  if (!o) return null;
  if (o.problem === "loose" || o.problem === "same" || o.problem === "hidden" || o.problem === "none" || o.problem === "elsewhere") return { problem: o.problem };
  const from = plainName(o.from), to = plainName(o.to);
  if (!from || !to || typeof o.allowed !== "boolean") return null;
  if (!o.allowed) return { from, to, allowed: false };
  const b = rec(o.brief), inside = b && parseNamesAnswer({ project: to, things: b.things, more: b.more });
  if (!b || !inside || !("things" in inside)) return null;
  const about = words(b.about, 1000), guide = words(b.guide, 2000);
  return { from, to, allowed: true, brief: { ...(about ? { about } : {}), ...(guide ? { guide } : {}), things: inside.things, ...(inside.more ? { more: inside.more } : {}) } };
}
