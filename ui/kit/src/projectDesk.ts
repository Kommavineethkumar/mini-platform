// A project keeps its own files and terminals (Labs: `labs.projectdesk`, on top of Projects; docs/design/projects.md, "Its files and
// terminals"). The Editor and Terminal hear which project the person is in, whether or not they have anything in it, and the workspace's
// other projects, so each can keep its tabs apart by project and say which one a tab is of. Of what is in a project an app hears only its
// own things, as in projectHere.ts. While someone else may be looking the names are left out; the grouping stays.
import { useEffect, useState } from "preact/hooks";
import type { LabCommandSource } from "./labSwitch";

/** The command the shell sends (ui/shell/src/frame/projectDeskFrames.ts). `{}`: the switch is off. */
export const DESK_COMMAND = "labs.projectDesk";
/** What an app says when the person picks a project in it: `{ type, project }`, null for none. The sidebar goes there. */
export const DESK_GO = "project.go";

export interface DeskProject {
  /** Stays the same for as long as the project is there: what an app keeps its tabs under. */
  id: string;
  /** Empty while someone else may be looking. */
  name: string;
  color: string;
  /** Where the project's own terminals start, as the person wrote it. */
  folder?: string;
  /** This app's own ids in it: the ones its sidebar rows have. */
  ids: ReadonlySet<string>;
}
export interface ProjectDesk {
  /** The workspace the word is about: an app that is in another one by now waits for the next word. */
  workspace: string;
  /** The project the person is in, or null. */
  here: DeskProject | null;
  /** Every project of the workspace, the one opened last first. */
  projects: readonly DeskProject[];
}

const MAX_PROJECTS = 200, MAX_IDS = 300;
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** What the shell said, or null when the switch is off or the message does not read. */
export function parseProjectDesk(args: unknown): ProjectDesk | null {
  const a = args as { workspace?: unknown; here?: unknown; projects?: unknown } | null | undefined;
  if (!a || typeof a.workspace !== "string" || !Array.isArray(a.projects)) return null;
  const projects = a.projects.slice(0, MAX_PROJECTS).flatMap((p: { id?: unknown; name?: unknown; color?: unknown; folder?: unknown; ids?: unknown } | null): DeskProject[] => {
    const id = text(p?.id, 200), folder = text(p?.folder, 512).trim(), color = text(p?.color, 9);
    if (!id) return [];
    return [{
      id, name: text(p?.name, 80).trim(), color: /^#[0-9a-f]{6}$/i.test(color) ? color : "", ...(folder ? { folder } : {}),
      ids: new Set((Array.isArray(p?.ids) ? p.ids : []).slice(0, MAX_IDS).filter((i: unknown): i is string => typeof i === "string" && i.length > 0)),
    }];
  });
  return { workspace: a.workspace, projects, here: projects.find((p) => p.id === a.here) ?? null };
}

let desk: ProjectDesk | null = null;
const subs = new Set<(d: ProjectDesk | null) => void>();
export function setProjectDesk(d: ProjectDesk | null): void {
  desk = d;
  for (const fn of [...subs]) fn(d);
}
/** The last word, for code outside a component. */
export const projectDeskNow = (): ProjectDesk | null => desk;
/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export const watchProjectDesk = (m: LabCommandSource): (() => void) =>
  m.on("command", (cmd) => { if (cmd?.name === DESK_COMMAND) setProjectDesk(parseProjectDesk(cmd.args)); });
/** Hear every change; answers how to stop. */
export function onProjectDesk(fn: (d: ProjectDesk | null) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; }

/** The projects and the one the person is in, or null with the switch off. Redraws when they change. */
export function useProjectDesk(): ProjectDesk | null {
  const [cur, setCur] = useState(desk);
  useEffect(() => { setCur(desk); return onProjectDesk(setCur); }, []);
  return cur;
}

/** The project a thing of this app is in: the one the person is in when it holds it, else the one opened last that does. */
export const deskProjectOf = (d: ProjectDesk | null, id: string): DeskProject | null =>
  (d?.here?.ids.has(id) ? d.here : d?.projects.find((p) => p.ids.has(id))) ?? null;
/** A project's folder as a path inside the workspace folder ("shop"), or null: it says none, says the workspace folder itself, or one outside it. */
export function deskFolderIn(p: Pick<DeskProject, "folder">): string | null {
  const f = (p.folder ?? "").trim().replace(/\\/g, "/").replace(/^\$\{workspace\}(?=\/|$)/, "").replace(/\/{2,}/g, "/");
  if (!f || /^(?:~|[A-Za-z]:|\$\{)/.test(f) || (f.startsWith("/") && !(p.folder ?? "").trim().startsWith("${"))) return null;
  const parts = f.split("/").filter((x) => x && x !== ".");
  return parts.length && !parts.includes("..") ? parts.join("/") : null;
}
/**
 * The project a file of the workspace folder is in: put there by hand (`deskProjectOf`), else the one whose folder holds it, the deepest
 * folder when one is inside another. `path` is as the Editor has it, from the workspace folder down.
 */
export function deskProjectAt(d: ProjectDesk | null, path: string): DeskProject | null {
  const hand = deskProjectOf(d, path);
  if (hand || !d) return hand;
  let best: DeskProject | null = null, long = 0;
  for (const p of d.projects) {
    const f = deskFolderIn(p);
    if (f && f.length > long && path.startsWith(`${f}/`)) { best = p; long = f.length; }
  }
  return best;
}
/** What to call a project; its name is not said while someone else may be looking. */
export const deskName = (p: Pick<DeskProject, "name"> | null): string => (p ? p.name || "A project" : "Everything");

/** Take the whole of Mini's sidebar to a project, or out of the one it is in. On the person's press only. */
export function goToProject(id: string | null, to: Pick<Window, "postMessage"> = window.parent): void {
  try { if (to !== window) to.postMessage({ mini: 1, type: DESK_GO, project: id }, "*"); } catch { /* the shell is gone */ }
}
