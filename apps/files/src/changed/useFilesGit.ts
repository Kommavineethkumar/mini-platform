// What changed since your last commit (Labs, `labsGitMarks`): one answer from git about the whole workspace folder, kept until
// something says that it may be old: the folder on screen was read again (its watch, or an act of Files), the open file was
// saved, git's own folder changed (a commit, a branch), the person came back to the window. Never a clock. Git is only read, and
// with the switch off, or no repository, nothing here is asked and everything is as before.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { holderOf } from "@mini/kit/src/gitFolders";
import { mini } from "@mini/sdk";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import { WORKSPACE } from "../policy";
import { lookAll } from "./gitHere";
import { changesIn, changesOf, countsOf, newestFirst, NO_COMMIT, rowOf, whyNot, type Change, type ChangedRow, type Why } from "./model";

export const GIT_KEY = "labsGitMarks";
/** Going to another folder asks again only when the last answer is older than this. */
const OLD_MS = 2000;
/** Quiet time after git's own folder changed: one commit writes several files. */
const SETTLE_MS = 250;
/** Files whose time is read for the order of the list, a few at once. */
export const TIMED = 400;
const AT_ONCE = 12;

const NONE: ReadonlyMap<string, Change> = new Map(), NO_COUNTS: ReadonlyMap<string, number> = new Map(), NO_PROJECTS: readonly string[] = [];
/** An app may hold 16 watches: this many projects are followed, the one on screen first. The others are asked again on coming back. */
const WATCHED = 6;

export interface GitHost {
  workspace: string | undefined;
  folder: string;
  /** The listing on screen: another array each time the folder is read. */
  entries: readonly unknown[];
  /** Files may read the folder, and has. */
  can: boolean;
  /** The Changed view is the list on screen. */
  viewing: boolean;
  /** The open file and which text of it, so that a save is heard. */
  open: string | null;
  revision: string | undefined;
}

interface Look { workspace?: string; head?: string; projects?: readonly string[]; changes?: ReadonlyMap<string, Change>; why?: Why }

export interface FilesGit {
  /** The switch is on and Files may read the folder. */
  on: boolean;
  /** Git answered, and there is a last commit. */
  ready: boolean;
  /** Why there is no answer. Beside `ready` it is only that the newest look failed. */
  why?: Why;
  changes: ReadonlyMap<string, Change>;
  counts: ReadonlyMap<string, number>;
  /** The changes in the folder on screen, however deep. */
  here: readonly Change[];
  /** The rows of the Changed view, or nothing while their times are read. */
  rows?: ChangedRow[];
  head: string;
  /** The folders of the projects, where the workspace folder is not in git and holds some that are. */
  projects: readonly string[];
  /** Another object with every answer of git. */
  answer: unknown;
  refresh: () => void;
}

/** When each file on disk last changed. One that can't be asked has no time. */
async function timesOf(changes: readonly Change[], go: () => boolean): Promise<Map<string, number>> {
  const out = new Map<string, number>(), todo = changes.filter((c) => c.mark !== "deleted").slice(0, TIMED).map((c) => c.path).reverse();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let path = todo.pop(); path !== undefined && go(); path = todo.pop()) {
      try { const { mtime } = await mini.fs.stat(`${WORKSPACE}/${path}`); if (mtime) out.set(path, mtime); } catch { /* it went meanwhile */ }
    }
  }));
  return out;
}

export function useFilesGit(host: GitHost): FilesGit {
  const { workspace, folder, entries } = host;
  const lab = useLabSwitch(GIT_KEY), on = lab && host.can;
  const [look, setLook] = useState<Look>({});
  /** Counts up when an answer on its way no longer counts: another workspace, the switch off, the folder taken back. */
  const turn = useRef(0), busy = useRef(false), again = useRef(false), asked = useRef(0);
  const onRef = useRef(on);
  onRef.current = on;

  const refresh = useCallback(async (how: { anew?: boolean; went?: boolean } = {}): Promise<void> => {
    if (!onRef.current || !labSwitchOn(GIT_KEY)) return;
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    asked.current = Date.now();
    const mine = turn.current, from = mini.context?.workspace, late = () => mine !== turn.current;
    try {
      const status = await lookAll(how);
      if (!late()) setLook(status.head ? { workspace: from, head: status.head, projects: status.projects, changes: changesOf(status) } : { workspace: from, why: NO_COMMIT });
    } catch (e) {
      const why = whyNot(e);
      // One look that failed takes nothing away; that there is no access or no repository does.
      if (!late()) setLook((l) => (why.kind === "failed" && l.workspace === from ? { ...l, why } : { workspace: from, why }));
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; void refresh(); }
    }
  }, []);

  useEffect(() => {
    if (!on) return;
    void refresh();
    const back = () => void refresh();
    window.addEventListener("focus", back);
    const offs = [mini.on("visibility", (v) => { if (v) void refresh(); }), mini.on("access", back)];
    return () => {
      window.removeEventListener("focus", back);
      for (const off of offs) off();
      turn.current++;
      setLook({});
    };
  }, [on, workspace, refresh]);

  // The same folder read again: something in it changed. Another folder: the answer holds for it too, unless it is old.
  const now = { on, folder, entries, open: host.open, revision: host.revision }, last = useRef(now);
  useEffect(() => {
    const had = last.current;
    last.current = now;
    const saved = had.open === now.open && had.revision !== undefined && now.revision !== undefined && had.revision !== now.revision;
    // Just turned on, or listed for the first time: it was asked above.
    if (!on || !had.on || (had.folder === folder && had.entries === entries && !saved)) return;
    if (saved || had.folder === folder || Date.now() - asked.current > OLD_MS) void refresh({ went: !saved && had.folder !== folder });
  }, [on, folder, entries, host.open, host.revision, refresh]);

  // A commit, or another branch, changes git's own folder and no file of the person's. Where `.git` is no folder (a copy that
  // shares its repository) or can't be watched, coming back to the window tells.
  const mine = look.workspace === workspace ? look : {}, ready = on && !!mine.changes;
  const all = mine.projects ?? NO_PROJECTS, own = holderOf(`${folder}/`, all), followed = [...(own ? [own] : []), ...all.filter((d) => d !== own)].slice(0, WATCHED).join("\n");
  useEffect(() => {
    if (!ready) return;
    const stops: (() => void)[] = [];
    let gone = false, timer: ReturnType<typeof setTimeout> | undefined;
    const heard = () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), SETTLE_MS); };
    for (const dir of followed.split("\n")) (async () => mini.fs.watch(`${WORKSPACE}/${dir ? `${dir}/` : ""}.git`, heard))().then((off) => { if (gone) off(); else stops.push(off); }, () => {});
    return () => { gone = true; clearTimeout(timer); for (const stop of stops) stop(); };
  }, [ready, workspace, refresh, followed]);

  const changes = ready && mine.changes ? mine.changes : NONE;
  const counts = useMemo(() => (changes.size ? countsOf(changes) : NO_COUNTS), [changes]);
  const here = useMemo(() => changesIn(changes, folder), [changes, folder]);

  // The times are read only for the view that shows them; what stood there stays until they are there.
  const [timed, setTimed] = useState<{ of: readonly Change[]; rows: ChangedRow[]; at: string }>();
  const place = JSON.stringify([workspace, folder]);
  const viewing = ready && host.viewing;
  useEffect(() => {
    if (!viewing) return;
    let live = true;
    void timesOf(here, () => live).then((times) => { if (live) setTimed({ of: here, rows: newestFirst(here, times).map((c) => rowOf(c, times)), at: place }); });
    return () => { live = false; };
  }, [viewing, here, place]);

  return {
    on, ready, why: on ? mine.why : undefined, changes, counts, here, head: mine.head ?? "", projects: mine.projects ?? NO_PROJECTS, answer: mine.changes,
    rows: viewing && timed?.at === place ? timed.rows : undefined,
    refresh: () => void refresh({ anew: true }),
  };
}
