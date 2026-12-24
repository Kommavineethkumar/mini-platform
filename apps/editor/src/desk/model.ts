// The Editor's open files kept apart by project (Labs: `labs.projectdesk`; docs/design/projects.md, "Its files and terminals").
// A desk is the row of tabs of one project, or of everything outside projects (null). One desk shows; the others the person
// has been to since the Editor opened are put aside here, as they were. The text of a file is not here: it stays with the
// Editor under its path, so a file open in two desks is one text, and its Undo and cursor are still there on return. Pure.
import type { ProjectDesk } from "@mini/kit";
import type { OpenSession } from "../session";

/** What a desk is kept under: the project's id, or null outside any project. */
export type DeskId = string | null;
export interface DeskTab { path: string; draft?: boolean }
export interface Desk<T> {
  tabs: T[];
  /** The one in front. */
  front: string | null;
  /** Its remembered files are not all back yet: they are asked for again when it shows, and nothing is stored for it until then. */
  owed: boolean;
}

/** A file asked for from outside this long before a switch goes along with it: one press can open a file and enter its project. */
export const ASKED_MS = 1_000;

/** The desk to show after the shell's word, or undefined when the word is about another workspace and the one shown stays. */
export function deskOf(word: ProjectDesk | null, workspace: string): DeskId | undefined {
  if (!word) return null;
  return word.workspace === workspace ? word.here?.id ?? null : undefined;
}

/** What a project never opened here starts with: the files open now that are in it, or null when none is. */
export function startWith(open: OpenSession | null, inside: ReadonlySet<string>): OpenSession | null {
  const paths = open?.paths.filter((p) => inside.has(p)) ?? [];
  if (!open || !paths.length) return null;
  return open.active && inside.has(open.active) ? { ...open, paths } : { paths, active: null };
}

export const countFiles = (n: number): string => (n === 0 ? "" : n === 1 ? "1 file" : `${n} files`);

/** The desks that are not on screen. */
export class Aside<T extends DeskTab> {
  private desks = new Map<DeskId, Desk<T>>();

  /** One that was never filled is not kept: it is read from storage when it shows. */
  put(id: DeskId, desk: Desk<T>): void { if (desk.owed && !desk.tabs.length) this.desks.delete(id); else this.desks.set(id, desk); }
  /** The desk to show, no longer aside; one not seen before is owed its files. */
  take(id: DeskId): Desk<T> {
    const desk = this.desks.get(id) ?? { tabs: [], front: null, owed: true };
    this.desks.delete(id);
    return desk;
  }
  get(id: DeskId): Desk<T> | undefined { return this.desks.get(id); }
  entries(): [DeskId, Desk<T>][] { return [...this.desks]; }
  clear(): void { this.desks.clear(); }

  /** The tab of `path`, from any desk. */
  tab(path: string): T | undefined {
    for (const { tabs } of this.desks.values()) { const t = tabs.find((x) => x.path === path); if (t) return t; }
    return undefined;
  }
  /** Every file that is open aside, each once. */
  tabs(): T[] {
    const all = new Map<string, T>();
    for (const { tabs } of this.desks.values()) for (const t of tabs) if (!all.has(t.path)) all.set(t.path, t);
    return [...all.values()];
  }

  /** Change the tabs, a new path included, in every desk. Answers the desks where something changed. */
  map(change: (t: T) => T): DeskId[] {
    const changed: DeskId[] = [];
    for (const [id, desk] of this.desks) {
      const tabs = desk.tabs.map(change);
      if (tabs.every((t, i) => t === desk.tabs[i])) continue;
      const at = desk.tabs.findIndex((t) => t.path === desk.front);
      this.desks.set(id, { ...desk, tabs, front: tabs[at]?.path ?? desk.front });
      changed.push(id);
    }
    return changed;
  }

  /** Let go of the desks nobody can go to any more. `kept` are their tabs that `keep` says hold something, `rest` the others. */
  release(gone: (id: string) => boolean, keep: (t: T) => boolean): { kept: T[]; rest: T[] } {
    const kept: T[] = [], rest: T[] = [];
    for (const [id, desk] of [...this.desks]) {
      if (id === null || !gone(id)) continue;
      this.desks.delete(id);
      for (const t of desk.tabs) (keep(t) ? kept : rest).push(t);
    }
    return { kept, rest };
  }
}

/** `more` after `tabs`, each file once. */
export function joined<T extends DeskTab>(tabs: readonly T[], more: readonly T[]): T[] {
  const out = [...tabs];
  for (const t of more) if (!out.some((x) => x.path === t.path)) out.push(t);
  return out;
}

/** A file asked for from outside just before a switch: where it was asked for, `was` open there or not, and what was in front. */
export interface Asked { path: string; at: number; was: boolean; front: string | null }

/** The file that was asked for goes from the desk being left to the one that shows, in front there; the one left is as it was before. */
export function carried<T extends DeskTab>(from: Desk<T>, to: Desk<T>, asked: Asked | null, now: number): { from: Desk<T>; to: Desk<T> } {
  const tab = asked && now - asked.at <= ASKED_MS ? from.tabs.find((t) => t.path === asked.path) : undefined;
  if (!asked || !tab) return { from, to };
  const tabs = asked.was ? from.tabs : from.tabs.filter((t) => t !== tab);
  const front = tabs.some((t) => t.path === asked.front) ? asked.front : tabs[0]?.path ?? null;
  return { from: { ...from, tabs, front }, to: { ...to, tabs: joined(to.tabs, [tab]), front: tab.path } };
}
