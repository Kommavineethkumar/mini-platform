// The project the person is in, as an app hears it (Labs: Projects, core setting `labs.projects`; docs/design/projects.md). While the
// sidebar is a project, the shell tells the apps that list things (ui/shell/src/frame/projectFrames.ts) with a `labs.project` command:
// the project's name and colour, and which of THIS app's own things are in it. An app hears nothing of what other apps have there,
// and hears `{}` when the person leaves the project, presents, locks the window or turns the switch off.
import { useEffect, useState } from "preact/hooks";
import type { LabCommandSource } from "./labSwitch";

/** The command the shell sends. */
export const PROJECT_COMMAND = "labs.project";
export interface ProjectPage { id: string; title: string; url: string }
export interface ProjectHere {
  name: string;
  color: string;
  /** This app's own ids: the ones its sidebar rows have. */
  ids: ReadonlySet<string>;
  /** Only the Browser and the Dashboard hear this: which project it is, the same each time. For their own notes, never shown. */
  key?: string;
  /** Only the Browser hears these: its own pages in the project, a closed one too. */
  pages: readonly ProjectPage[];
  /** Only Files and the Browser hear this: the folder the project's work is in, as a path in the workspace. */
  folder?: string;
}

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const MAX = 300;

/** What the shell said, or null when there is no project or the message does not read. */
export function parseProjectHere(args: unknown): ProjectHere | null {
  const a = args as { key?: unknown; name?: unknown; color?: unknown; ids?: unknown; pages?: unknown; folder?: unknown } | null | undefined;
  const name = text(a?.name, 80).trim();
  if (!a || !name || !Array.isArray(a.ids)) return null;
  const pages = (Array.isArray(a.pages) ? a.pages : []).slice(0, MAX).flatMap((p: { id?: unknown; title?: unknown; url?: unknown } | null) => {
    const id = text(p?.id, 2100), url = text(p?.url, 4096);
    return id && /^https?:\/\//i.test(url) ? [{ id, url, title: text(p?.title, 200).trim() || url }] : [];
  });
  const key = text(a.key, 200), folder = text(a.folder, 513);
  return {
    name, pages, ...(folder && folder.length <= 512 ? { folder } : {}),
    ...(/^[\w:.-]{1,120}$/.test(key) ? { key } : {}),
    color: /^#[0-9a-f]{6}$/i.test(text(a.color, 9)) ? String(a.color) : "",
    ids: new Set(a.ids.slice(0, MAX).filter((i): i is string => typeof i === "string" && i.length > 0)),
  };
}

/** The message an app says it with (ui/shell/src/frame/projectKeepFrames.ts). */
export const PROJECT_KEEP = "project.keep";
/**
 * Something this app just made goes in a project, once the sidebar lists it: `id` as its row there has it. `project` when the person started
 * it for one by a press; without it, the project the window is in. Mini decides, and says nothing back.
 */
export function keepInProject(id: string, project?: string): void {
  try { if (window.parent !== window) window.parent.postMessage({ mini: 1, type: PROJECT_KEEP, id, ...(project ? { project } : {}) }, "*"); } catch { /* the shell is gone */ }
}
/** The command that tells the Browser which of its tabs are in any project: ids alone, so what it keeps of a closed page is for those. */
export const PROJECT_PAGES_COMMAND = "labs.projectPages";
export const MAX_PROJECT_PAGES = 2000;
/** The ids the shell said, or null when the switch is off or the message does not read. */
export function parseProjectPages(args: unknown): ReadonlySet<string> | null {
  const ids = (args as { ids?: unknown } | null | undefined)?.ids;
  return Array.isArray(ids) ? new Set(ids.slice(0, MAX_PROJECT_PAGES).filter((i): i is string => typeof i === "string" && i.length > 0)) : null;
}

let here: ProjectHere | null = null;
const subs = new Set<(p: ProjectHere | null) => void>();
export function setProjectHere(p: ProjectHere | null): void {
  here = p;
  for (const fn of [...subs]) fn(p);
}
/** The project the person is in now, for code that is not drawing. */
export const projectHere = (): ProjectHere | null => here;
/** Told at once of the project the person is in, and each time it changes. */
export function onProjectHere(fn: (p: ProjectHere | null) => void): () => void {
  subs.add(fn);
  fn(here);
  return () => { subs.delete(fn); };
}
/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export const watchProjectHere = (m: LabCommandSource): (() => void) =>
  m.on("command", (cmd) => { if (cmd?.name === PROJECT_COMMAND) setProjectHere(parseProjectHere(cmd.args)); });

/** The project the person is in, or null. Redraws when it changes. */
export function useProjectHere(): ProjectHere | null {
  const [cur, setCur] = useState(here);
  useEffect(() => {
    setCur(here);
    subs.add(setCur);
    return () => { subs.delete(setCur); };
  }, []);
  return cur;
}

/** `list` in two: what is in the project, then the rest, each in the order it had. Without a project, or with none of it, all is rest. */
export function inProjectFirst<T>(list: readonly T[], project: ProjectHere | null, idOf: (x: T) => string): { inside: T[]; rest: T[] } {
  const inside = project ? list.filter((x) => project.ids.has(idOf(x))) : [];
  return inside.length ? { inside, rest: list.filter((x) => !project?.ids.has(idOf(x))) } : { inside: [], rest: [...list] };
}
/** The words over the part of a list that is in the project. */
export const inProjectLabel = (p: Pick<ProjectHere, "name">): string => `In ${p.name}`;
