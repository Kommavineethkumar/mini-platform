// How the workspace's projects are set up, side by side (Labs: `labs.projectdesk`; docs/design/projects.md, "In the Editor"), the Editor's
// half: when it is offered, whether the panel shows, and what was chosen in it, which stays when a file is opened from it. The panel
// (./SetupGrid) with its reading (./setupFiles) loads when it first opens. Nothing is asked before that but on the empty screen of a project,
// where its folder is listed once to see whether it has any setup. With the switch off nothing is asked, read or shown.
import type { Text } from "@codemirror/state";
import type { DeskProject, ProjectDesk } from "@mini/kit";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { fsx } from "../files";
import { isSetup, PLACES, type SetupProject, setupProjects, shownColumns } from "./setupNames";

export interface SetupParts {
  word: ProjectDesk | null;
  /** The project shown. */
  here: DeskProject | null;
  /** The folder was taken back: nothing is read or written. */
  taken: boolean;
  /** No file is open in the project shown. */
  empty: boolean;
  /** The text of an open file as it is this instant, whichever project's row of tabs it is in; and whether it differs from what was saved. */
  docOf(path: string): Text | undefined;
  edited(path: string): boolean;
  /** Take in what is being typed in a table. */
  takeIn(): void;
  /** Its lines end the Windows way. */
  crlf(path: string): boolean;
  /** Open `path` compared with the same file in `project`, where it is at `there`. */
  compare(path: string, project: DeskProject, there: string): void;
  /** New files are in the folder. */
  made(paths: readonly string[]): void;
}

export interface SetupFile { size: number; mtime: number }
const code = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;
/** The setup files of one project, by their path below its folder. The folder and the few known places in it are listed, nothing is read. */
export async function listSetup(folder: string): Promise<Map<string, SetupFile>> {
  const out = new Map<string, SetupFile>();
  // A project's folder that is not made yet has nothing in it; the first file copied there makes it.
  const top = await fsx.list(folder).catch((e: unknown) => { if (code(e) === "not_found") return []; throw e; });
  const take = (at: string, entries: typeof top) => {
    // A link counts as the file it may lead to: a copy would be refused where one is.
    for (const e of entries) if ((e.kind === "file" || e.kind === "symlink") && isSetup(at + e.name)) out.set(at + e.name, { size: e.size, mtime: e.mtime });
  };
  take("", top);
  await Promise.all(PLACES.filter((p) => top.some((e) => e.name === p.within && e.kind !== "file")).map(async (p) => {
    try { take(`${p.list}/`, await fsx.list(`${folder}/${p.list}`)); } catch (e) { if (code(e) !== "not_found") throw e; }
  }));
  return out;
}

/** What was chosen in the panel, by the projects' ids: the one compared with, the ones that show, and the rows whose details are open. */
export interface SetupPick { base: string | null; columns: string[] | null; open: ReadonlySet<string> }
const NOTHING: SetupPick = { base: null, columns: null, open: new Set() };
const noFolder: string[] = [];

export function useSetup(parts: SetupParts) {
  const now = useRef(parts); now.current = parts;
  const { word, here, taken, empty } = parts;
  // The shell says the projects again when anything in them changes: only another folder, name or colour is news here.
  const list = setupProjects(word, here), key = JSON.stringify(list.map((p) => [p.project.id, p.folder, p.project.name, p.project.color]));
  const all = useMemo(() => list, [key]);
  const offered = !taken && all.length > 1, hereId = here?.id ?? null;
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<SetupPick>(NOTHING);
  /** Counts the times the folders are worth another look. */
  const [stamp, again] = useReducer((n: number) => n + 1, 0);
  // What was chosen is for the project it was chosen in.
  useEffect(() => setPick(NOTHING), [hereId]);
  useEffect(() => { if (!offered) setOpen(false); }, [offered]);
  const showing = open && offered, columns = useMemo(() => shownColumns(all, pick.columns), [all, pick.columns]);

  // The empty screen of a project without any setup, while another one has some.
  const own = hereId && all[0]?.project.id === hereId ? all[0].folder : null, asks = offered && empty && own !== null;
  const [bare, setBare] = useState<string | null>(null);
  useEffect(() => {
    if (!asks || !own) return;
    let live = true;
    void (async () => {
      if ((await listSetup(own)).size) return false;
      for (const p of all.slice(1)) if (live && (await listSetup(p.folder).catch(() => null))?.size) return true;
      return false;
    })().catch(() => false).then((yes) => { if (live) setBare(yes ? own : null); });
    return () => { live = false; };
  }, [asks, own, all, stamp]);

  const looks = useRef(false); looks.current = showing || asks;
  /** The folders to follow while the panel shows. */
  const folder = useMemo(() => (showing ? columns.map((c) => c.folder) : noFolder), [showing, columns]);
  return {
    /** At least two projects have a folder here. */
    offered,
    /** The empty screen may offer it. */
    bare: asks && bare === own,
    showing, all, columns, here: hereId, pick, setPick, stamp, folder,
    show: useCallback(() => { now.current.takeIn(); setOpen(true); }, []),
    /** The empty screen looks again: files may have been copied. */
    close: useCallback(() => { setOpen(false); again(undefined); }, []),
    /** Something changed in a followed folder, or the Editor is back in front. */
    check: useCallback(() => { if (looks.current) again(undefined); }, []),
    parts: now,
  };
}
export type Setup = ReturnType<typeof useSetup>;
export type { SetupProject };
