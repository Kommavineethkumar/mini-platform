// Where you left off in the code (Labs, `labsCodeLeftOff`), the Editor's half: after a real break it looks once, at what the
// Editor itself keeps on this device (lastWork.ts, drafts, pins) and at what git says of the folder where that may be read.
// Nothing is looked at while the switch is off, and nothing is said when there is nothing worth saying.
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain, fsx } from "../files";
import { changedFiles, reviewPaths } from "../gitchanges/files";
import { fileDraftKey } from "../hostDrafts";
import { useLabSwitch } from "../labSwitch";
import type { LastWorkStore } from "../lastWork";
import { basename, MAX_OPEN_BYTES } from "../paths";
import { gitHere, repoHere, repoName } from "../repos/here";
import { loadPlaces } from "../place";
import { spotNow } from "../sameLine";
import { due, type LeftOff, worthSaying } from "./found";

const linesOf = (text: string) => { const all = text.split(/\r\n?|\n/); return { lines: all.length, line: (n: number) => ({ text: all[n - 1] ?? "" }) }; };
const orNothing = <T,>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

export interface LeftOffDeps {
  work: LastWorkStore;
  workspace(): string;
  /** Counts up when the tabs of a workspace are back; 0 before that. */
  restored: number;
  /** Whether this view was opened for a file, or for a text from another app: then it has something to do already. */
  launched(): Promise<boolean>;
  /** The folder, or the Editor's own storage, is taken back (accessTaken.ts). */
  taken: boolean;
  docOf(path: string): Text | undefined;
  /** Open `path`, and go to a line of it worked out once it is open. */
  go(path: string, line?: (doc: Text) => { line: number; column: number }): Promise<void>;
}

export function useLeftOff(d: LeftOffDeps) {
  const lab = useLabSwitch("labsCodeLeftOff"), on = lab && !d.taken;
  const [found, setFound] = useState<{ ws: string; about: LeftOff } | null>(null);
  const [asking, setAsking] = useState(false);
  const now = useRef(d); now.current = d;
  const onRef = useRef(on); onRef.current = on;
  const turn = useRef(0), { work, restored } = d;
  const close = useCallback(() => { turn.current++; setFound(null); }, []);

  const look = useCallback(async (used: number) => {
    if (!onRef.current || !due({ used, told: work.facts.told }, Date.now())) return;
    const mine = ++turn.current, ws = now.current.workspace(), kv = mini.kv, { edit: last } = work.facts;
    const [edit, git, drafts, pins] = await Promise.all([
      orNothing((async (): Promise<LeftOff["edit"]> => {
        if (!last) return undefined;
        const held = now.current.docOf(last.path)?.toString() ?? ((await orNothing(kv.get(fileDraftKey(last.path), ws))) as { text?: unknown } | null | undefined)?.text;
        if (typeof held !== "string" && (await fsx.stat(last.path)).size > MAX_OPEN_BYTES) return undefined;
        const text = typeof held === "string" ? held : await fsx.read(last.path), { line } = spotNow(last, linesOf(text));
        const part = await orNothing(import("./partHere").then((m) => m.partHere(basename(last.path), text, line)));
        return { path: last.path, line, at: last.at, ...(part ? { part } : {}) };
      })()),
      orNothing((async (): Promise<LeftOff["git"]> => {
        const status = await gitHere.status(), dir = repoHere.dir;
        if (!status.head) return undefined;
        return { branch: status.branch ?? null, ...(dir ? { project: repoName(dir, repoHere.all) } : {}), files: changedFiles(status, await gitHere.diff({ ...(dir ? { repo: status.repo } : {}), base: "HEAD", includeUntracked: true, stat: true })) };
      })()),
      orNothing((async () => { const head = fileDraftKey(""); return (await kv.list(head, ws)).map((k) => k.slice(head.length)).filter(Boolean); })()),
      orNothing((async () => (await loadPlaces(kv, ws)).places.pins.map((p) => p.path))()),
    ]);
    if (mine !== turn.current || !onRef.current || ws !== now.current.workspace()) return;
    const about: LeftOff = { ...(edit ? { edit } : {}), ...(git ? { git } : {}), drafts: drafts ?? [], pins: pins ?? [] };
    if (!worthSaying(about)) return;
    work.told();
    setFound({ ws, about });
  }, [work]);

  // Once the tabs are back.
  const first = useRef(true);
  useEffect(() => {
    if (!restored || !on) return;
    const opening = first.current;
    first.current = false;
    void (opening ? now.current.launched().catch(() => false) : Promise.resolve(false)).then((busy) => { if (!busy) void look(work.facts.before); });
  }, [restored, on, look, work]);
  // The Editor often stays open for days: coming back to it after a break counts as opening it.
  useEffect(() => {
    if (!on) { close(); return; }
    const offs = [
      mini.on("visibility", (v) => { if (v) void look(work.facts.used); }),
      mini.on("context", close),
    ];
    work.onEdit = close; // typing again: the person has carried on
    return () => { for (const off of offs) off(); work.onEdit = undefined; };
  }, [on, look, close, work]);

  const about = found && found.ws === d.workspace() ? found.about : null;
  return {
    about: on ? about : null,
    close,
    /** To the line of the last edit, wherever it is in the file now. */
    carryOn: () => {
      const last = work.facts.edit;
      close();
      if (last) void now.current.go(last.path, (doc) => spotNow(last, doc)).catch(() => {}); // the Editor says why itself
    },
    open: (path: string) => { void now.current.go(path).catch(() => {}); },
    asking,
    /** Into the Agent's own box, where the person reads and sends it. */
    ask: async () => {
      if (!about || asking) return;
      setAsking(true);
      try {
        const { catchUpAsk } = await import("./model");
        const patch = about.git?.files.length ? (await gitHere.diff({ base: "HEAD", includeUntracked: true, paths: reviewPaths(about.git.files) })).patch ?? "" : "";
        const r = await mini.intents.send(catchUpAsk(about, patch, Date.now())); // what went wrong there, Mini has said itself
        if (r?.ok) close();
      } catch (e) { mini.ui.toastError(`Could not hand this to the Agent. ${explain(e)}`); }
      finally { setAsking(false); }
    },
  };
}
export type LeftOffNow = ReturnType<typeof useLeftOff>;
