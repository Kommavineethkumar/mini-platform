// Which project's files the Editor shows (./model), the Editor's half: it hears the shell, puts the tabs on screen aside and brings the
// others back. Nothing is closed and nothing is asked. A desk seen for the first time here comes back from storage (session.ts) the way
// the workspace's tabs do at the start. With the switch off there is one desk, null, and everything is as it was before there were any.
import { goToProject, onProjectDesk, projectDeskNow, useProjectDesk, type DeskProject, type ProjectDesk } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { movedPath } from "../kinMoves";
import { type OpenSession, type SessionStore, toSession } from "../session";
import { projectsOf } from "./finding";
import { Aside, type Asked, ASKED_MS, carried, countFiles, type Desk, type DeskId, type DeskTab, deskOf, joined, startWith } from "./model";

interface OpenTab extends DeskTab { kind: string; dirty: boolean }
/** What the desks need of the Editor (App.tsx). */
export interface DesksParts<T> {
  workspace: { current: string };
  tabs: { current: T[] };
  front: { current: string | null };
  /** True until the files of the desk on screen are back. */
  restoring: { current: boolean };
  store: SessionStore;
  /** Whether the person wants files back at all (the profile's setting). */
  reopen(): boolean;
  cursor(): { line: number; column: number };
  /** The text of the file differs from what was saved, or is being saved now. */
  edited(path: string): boolean;
  saving(path: string): boolean;
  /** Take in what is being typed, and note where the file in front is. */
  leave(): void;
  put(tabs: T[]): void;
  /** Bring this one of the tabs to the front, or none, after a switch. */
  show(path: string | null): void;
  /** Bring the desk's remembered files back; `keepFront` leaves the one in front there. */
  restore(keepFront: boolean): Promise<void>;
  /** Look whether open files changed on disk. */
  look(): void;
  /** Let go of the text of a file that is open nowhere. */
  drop(path: string): void;
}

/** A project that was asked for shows within this long, or the file that was to open there is forgotten. */
const THERE_MS = 5_000;
const NEVER: Desk<never> = { tabs: [], front: null, owed: true };

export function useDesks<T extends OpenTab>(parts: DesksParts<T>) {
  const now = useRef(parts); now.current = parts;
  const said = useProjectDesk();
  const word = said && said.workspace === parts.workspace.current ? said : null;
  const [shown, setShown] = useState<{ id: DeskId; coming: boolean }>(() => ({ id: deskOf(projectDeskNow(), parts.workspace.current) ?? null, coming: false }));
  const first = useRef(shown.id);

  const api = useMemo(() => {
    const aside = new Aside<T>();
    /** The desk on screen. A render can be behind it, so what is written goes by this one. */
    let id: DeskId = first.current;
    /** Counts the switches, so a desk still coming back can tell that it is no longer the one wanted; and the workspaces. */
    let turn = 0, visit = 0, begun = false, switched = false, brought = false;
    let run: Promise<void> = Promise.resolve();
    let asked: Asked | null = null, heard = !!projectDeskNow();
    /** What to open once this project shows: the shell is asked to go there, and its word comes a moment later. */
    let there: { to: string; at: number; open(): void } | null = null;
    /** What was open where the person came from, for a project never opened here; undefined when that was not back yet itself. */
    let before: OpenSession | null | undefined;
    /** How many files the desks not seen in this view have, once it was asked. */
    const counts = new Map<DeskId, number>();

    const p = () => now.current;
    const redraw = () => setShown((s) => ({ ...s }));
    const has = (path: string) => p().tabs.current.some((t) => t.path === path);
    /** A tab as it is this instant: its text may have been edited, saved or undone from another desk. */
    const fresh = (t: T): T => { const dirty = t.draft || t.kind !== "text" ? t.dirty : p().edited(t.path); return dirty === t.dirty ? t : { ...t, dirty }; };
    /** What a tab holds is nowhere but here. */
    const unsaved = (t: T) => !!t.draft || t.dirty || p().edited(t.path) || p().saving(t.path);
    const sessionOf = (d: Desk<T>, at?: { line: number; column: number }) => toSession(d.tabs.map((t) => t.path), d.front, at);
    const store = (desk: DeskId, d: Desk<T>, at?: { line: number; column: number }) => { if (!d.owed) p().store.save(p().workspace.current, sessionOf(d, at), desk); };

    /** The projects that are gone, or all of them with the switch off: their unsaved files come to the ones outside projects. */
    const release = (say: ProjectDesk | null): { kept: T[]; drop(): void } => {
      const { kept, rest } = aside.release((x) => !say?.projects.some((q) => q.id === x), unsaved);
      return { kept: kept.map(fresh), drop: () => { for (const t of rest) if (!has(t.path) && !aside.tab(t.path)) p().drop(t.path); } };
    };
    const keepOutside = (kept: T[]) => {
      const more = kept.filter((t) => !has(t.path));
      if (!more.length) return;
      const out = aside.get(null) ?? NEVER, next: Desk<T> = { ...out, tabs: joined<T>(out.tabs, more) };
      aside.put(null, next);
      store(null, next);
    };

    const hear = (say: ProjectDesk | null) => {
      const to = deskOf(say, p().workspace.current);
      if (say) heard = true;
      if (to === undefined) return; // about another workspace: the one shown stays until this one's word
      if (to === id) {
        const { kept, drop } = release(say);
        if (id === null) { if (kept.length) p().put(joined(p().tabs.current, kept)); } else keepOutside(kept);
        drop();
        if (kept.length) redraw();
        return;
      }
      p().leave();
      const at = p().front.current, was: Desk<T> = { tabs: p().tabs.current.map(fresh), front: at, owed: p().restoring.current };
      const step = carried(was, aside.take(to), asked, Date.now());
      asked = null;
      before = was.owed ? undefined : sessionOf(step.from);
      store(id, step.from, step.from.front === at ? p().cursor() : undefined);
      aside.put(id, step.from);
      const { kept, drop } = release(say);
      let next = step.to;
      if (to === null && kept.length) next = { ...next, tabs: joined(next.tabs, kept), front: next.front ?? (next.owed ? null : kept[0]?.path ?? null) };
      id = to; turn++; switched = true;
      p().restoring.current = next.owed;
      p().put(next.tabs.map(fresh));
      if (to !== null) keepOutside(kept);
      drop();
      p().show(next.front);
      setShown({ id: to, coming: next.owed });
      // Before the first restore the Editor is still starting: that one brings back the desk it finds.
      if (!next.owed) p().look(); else if (begun) run = p().restore(next.front !== null);
      // Last, so it comes in front of what the project remembers, also of what is still coming back.
      const want = there; there = null;
      if (want?.to === to && Date.now() - want.at <= THERE_MS) want.open();
    };

    /** The files of a desk never opened in this workspace: those open now that are in the project. */
    const startOf = async (ws: string, desk: string): Promise<OpenSession | null> => {
      const say = projectDeskNow(), inside = say?.workspace === ws && say.here?.id === desk ? say.here.ids : undefined;
      if (!inside?.size) return null;
      return startWith(before === undefined ? await p().store.load(ws, p().reopen()) : before, inside);
    };

    return {
      hear,
      idNow: () => id,
      turn: () => turn,
      /** The remembered files of the desk on screen. */
      remembered: (): Promise<OpenSession | null> => {
        const ws = p().workspace.current, desk = id, kept = p().store.load(ws, p().reopen(), desk);
        return desk === null ? kept : kept.then((s) => s ?? startOf(ws, desk));
      },
      /** The first restore of a workspace. Settles once the files of the desk on screen are back, whichever that is by then. */
      restore: async (keepFront: boolean): Promise<void> => {
        begun = true;
        run = p().restore(keepFront);
        for (let last: Promise<void> | null = null; last !== run;) { last = run; await last; }
      },
      /** The files of the desk on screen are back. */
      arrived: () => { setShown((s) => (s.coming ? { ...s, coming: false } : s)); if (brought) { brought = false; p().look(); } },
      /** Another workspace: its desk is the one the shell last said for it. */
      clear: () => {
        aside.clear(); counts.clear();
        id = deskOf(projectDeskNow(), p().workspace.current) ?? null;
        turn++; visit++; begun = switched = brought = false; asked = there = null; before = undefined;
        setShown({ id, coming: false });
      },

      /**
       * A file was asked for from outside the Editor, and is about to open or come to the front. Only a view that is starting takes notice: the
       * press that opened it can come before the shell's first word of the project it was made in. Later a file stays where it was opened.
       */
      asked: (path: string) => {
        if (heard) return;
        if (asked?.path === path && Date.now() - asked.at <= ASKED_MS) return;
        asked = { path, at: Date.now(), was: has(path), front: p().front.current };
      },
      /** Go to a project and open something there, never in the one being left. Forgotten when another one shows first, or none does. */
      openThere: (to: string, open: () => void) => { if (to === id) { open(); return; } there = { to, at: Date.now(), open }; goToProject(to); },
      /** Whether `path` is open in a desk that is aside. */
      holds: (path: string): boolean => !!aside.tab(path),
      /** The open file `path`, on screen or aside. */
      tab: (path: string | null | undefined): T | undefined => (path ? p().tabs.current.find((t) => t.path === path) ?? aside.tab(path) : undefined),
      /** Every open file, the ones on screen first. */
      every: (): T[] => joined(p().tabs.current, aside.tabs()),
      /** The tab of a file open aside, for the desk on screen: its text is already here. */
      copy: (path: string): T | undefined => { const t = aside.tab(path); if (t) brought = true; return t && fresh(t); },
      /** Open a file that is open aside here too. */
      bring: (path: string): boolean => {
        const t = has(path) ? undefined : aside.tab(path);
        if (!t) return false;
        p().put([...p().tabs.current, fresh(t)]);
        p().look();
        return true;
      },
      patch: (path: string, patch: Partial<T>) => { if (aside.map((t) => (t.path === path ? { ...t, ...patch } : t)).length) redraw(); },
      /** Files have other paths now. `change` answers the same tab when it is not one of them. */
      moved: (change: (t: T) => T) => { for (const desk of aside.map(change)) { const d = aside.get(desk); if (d) store(desk, d); } },
      /** The same for the desks that are only in storage. */
      movedStored: (from: string, to: string) => {
        const say = projectDeskNow(), ws = p().workspace.current;
        if (say?.workspace !== ws) return;
        for (const desk of [null, ...say.projects.map((q) => q.id)]) {
          if (desk === id || aside.get(desk)?.owed === false) continue;
          void p().store.load(ws, true, desk).then((s) => {
            if (!s || ws !== p().workspace.current || !s.paths.some((x) => movedPath(x, from, to) !== null)) return;
            const at = (x: string) => movedPath(x, from, to) ?? x;
            p().store.save(ws, { ...s, paths: s.paths.map(at), active: s.active && at(s.active) }, desk);
          });
        }
      },

      /** Whether each of these files is remembered as open in a desk that has it. */
      confirmed: async (workspace: string, paths: readonly string[]): Promise<boolean> => {
        const by = new Map<DeskId, string[]>();
        for (const path of paths) {
          const desk = has(path) ? { id } : aside.entries().filter(([, d]) => !d.owed && d.tabs.some((t) => t.path === path)).map(([x]) => ({ id: x }))[0];
          if (!desk) return false;
          by.set(desk.id, [...(by.get(desk.id) ?? []), path]);
        }
        return (await Promise.all([...by].map(([desk, list]) => p().store.confirmed(workspace, list, desk)))).every(Boolean);
      },

      /** Showing another desk is not a press here: while the person is in Mini's sidebar the keyboard stays there. */
      mayFocus: (): boolean => !switched || document.hasFocus(),
      /** "3 files", for the menu of projects. A desk not seen in this view is counted in storage, once. */
      openIn: (desk: DeskId): string => {
        if (desk === id) return p().restoring.current ? "" : countFiles(p().tabs.current.length);
        const d = aside.get(desk);
        if (d && !d.owed) return countFiles(d.tabs.length);
        if (!counts.has(desk)) {
          counts.set(desk, 0);
          const mine = visit;
          void p().store.load(p().workspace.current, p().reopen(), desk).then((s) => { if (s?.paths.length && mine === visit) { counts.set(desk, s.paths.length); redraw(); } });
        }
        return countFiles(counts.get(desk) ?? 0);
      },
    };
  }, []);

  const projectOf = useMemo(() => projectsOf(word), [word]);
  useEffect(() => { api.hear(projectDeskNow()); return onProjectDesk(api.hear); }, [api]);

  return {
    ...api,
    /** The desk as drawn, and whether its files are still on their way. */
    id: shown.id, coming: shown.coming, word,
    /** The project shown, for its name. */
    here: word?.here && word.here.id === shown.id ? word.here : null,
    /** The project a file is in, by hand or by its folder. */
    projectOf,
    /** The other project a file is in, or null: in its own project a file says nothing. */
    otherOf: (path: string): DeskProject | null => { const of = projectOf(path); return of && of.id !== shown.id ? of : null; },
  };
}
export type Desks<T extends OpenTab> = ReturnType<typeof useDesks<T>>;
