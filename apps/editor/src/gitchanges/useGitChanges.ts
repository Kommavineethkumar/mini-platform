// Changes since your last commit (Labs, `labsGitChanges`), the Editor's half: what git says of the folder, the last commit's
// text of the file in front for the marks in the margin (../changes), the panel, and the hand-off to the Agent. Git is only
// read, and nothing at all is asked while the switch is off. It is asked again when an open file was saved or read again, when
// the person comes back to the window, and when the Editor's own folder watch hears something: never on a clock.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import type { GitDiff, GitStatus } from "@mini/types";
import { type DiffRow, collapse, diffLines, splitLines } from "../diff";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { type ChangedFile, changedFiles, NO_COMMIT, reviewAsk, reviewPaths, specOf, type Why, whyNot } from "./model";
import { textBefore, breaksChanged, firstLine, patchOf, type PathPatch, readPatch, rowsOf } from "./patch";

/** One file against the last commit, for the Diff view: rows, or in words why there are none. */
export interface Compared { rows: DiffRow[]; note?: string; title?: string }
interface Look { status?: GitStatus; diff?: GitDiff; why?: Why }
/** `key`: the commit, and the name the file had in it. `text`: null when there is none to compare with, for the reason in `says`. */
interface Base { key: string; text: Text | null; says?: string; again?: boolean }

const NOT_IN = "This file is not in your last commit, so it has no lines to compare with", NOT_KNOWN = "What changed in this file since your last commit can't be worked out line by line";

const patchFor = async (path: string, from?: string): Promise<PathPatch> => {
  const d = await mini.git.diff({ base: "HEAD", includeUntracked: true, paths: (from ? [path, from] : [path]).map(specOf) });
  return patchOf(readPatch(d.patch ?? "", d.truncated), path);
};
/** Whether the last commits hold the file at all: an ignored file has no changes to name, and no old text either. */
const committed = async (path: string): Promise<boolean> => (await mini.git.log({ paths: [specOf(path)], limit: 1 })).length > 0;

/** `front`: the file in front, when it is a text file of the folder. `files`: the open ones with the time they were last read or saved. */
export function useGitChanges({ front, files: open, taken, other, onShow }: { front: string | null; files: readonly { path: string; mtime: number }[]; taken: boolean; other: boolean; onShow(): void }) {
  const lab = useLabSwitch("labsGitChanges"), asks = lab && !taken;
  const [look, setLook] = useState<Look>({});
  const [shown, setShown] = useState(false);
  const [version, setVersion] = useState(0);
  const bases = useRef(new Map<string, Base>());
  /** Counts up when what is on the way no longer counts: another workspace, the switch off, the folder taken back. */
  const turn = useRef(0), began = useRef(false), busy = useRef(false), again = useRef(false), was = useRef(shown);
  const asksRef = useRef(asks); asksRef.current = asks;
  was.current = shown;

  const refresh = useCallback(async (): Promise<void> => {
    if (!asksRef.current) return;
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    const mine = turn.current, late = () => mine !== turn.current;
    try {
      const status = await mini.git.status();
      if (late()) return;
      if (!status.head) { setLook({ why: NO_COMMIT }); return; }
      setLook((l) => ({ status, ...(l.diff && l.status?.head === status.head ? { diff: l.diff } : {}) }));
      if (!was.current) return;
      const diff = await mini.git.diff({ base: "HEAD", includeUntracked: true, stat: true });
      if (!late()) setLook({ status, diff });
    } catch (e) {
      const why = whyNot(e);
      // One look that failed takes nothing away; that there is no access or no commit does.
      if (!late()) setLook((l) => (why.kind === "failed" ? { ...l, why } : { why }));
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; void refresh(); }
    }
  }, []);

  const forget = useCallback(() => { turn.current++; bases.current.clear(); setLook({}); setShown(false); setVersion((v) => v + 1); }, []);
  useEffect(() => {
    if (!asks) { if (began.current) forget(); return; }
    began.current = true;
    void refresh();
    const back = () => void refresh();
    window.addEventListener("focus", back);
    const offs = [
      mini.on("visibility", (v) => { if (v) void refresh(); }),
      mini.on("access", back),
      mini.on("context", () => { forget(); void refresh(); }),
    ];
    return () => { window.removeEventListener("focus", back); for (const off of offs) off(); };
  }, [asks, forget, refresh]);

  // An open file was saved, or read again from disk: its time moved.
  const times = useRef(new Map<string, number>());
  const stamp = open.map((f) => `${f.path}\0${f.mtime}`).join("\n");
  useEffect(() => {
    const last = times.current;
    times.current = new Map(open.map((f) => [f.path, f.mtime]));
    for (const path of bases.current.keys()) if (!times.current.has(path)) bases.current.delete(path);
    if (open.some((f) => { const t = last.get(f.path); return t !== undefined && t !== f.mtime; })) void refresh();
  }, [stamp, refresh]);

  const { status, diff } = look;
  const ready = asks && !!status;
  const files = useMemo(() => (status ? changedFiles(status, diff) : []), [status, diff]);
  const head = status?.head ?? "", from = front === null ? undefined : files.find((f) => f.path === front)?.from;

  // The last commit's text of the file in front. It stays right until there is another commit, whatever is typed or saved.
  useEffect(() => {
    if (!ready || front === null) return;
    const path = front, key = `${head}\0${from ?? ""}`, had = bases.current.get(path);
    if (had?.key === key && !had.again) return;
    const mine = turn.current;
    let here = true;
    const keep = (next: Base) => {
      if (!here || mine !== turn.current) return;
      const old = bases.current.get(path)?.text;
      const text = old && next.text && old.eq(next.text) ? old : next.text;
      bases.current.set(path, { ...next, text });
      if (text !== old) setVersion((v) => v + 1);
    };
    void (async () => {
      // The patch and the text must be of one moment, so the file is looked at before and after.
      for (let tries = 0; tries < 2; tries++) {
        const t = await fsx.stat(path), p = await patchFor(path, from), text = await fsx.read(path), then = await fsx.stat(path);
        if (t.mtime !== then.mtime || t.size !== then.size) continue;
        const old = textBefore(text, p), core = loadedEditorCore();
        if (old === "new" || (!p.now && !p.gone && !(await committed(path)))) keep({ key, text: null, says: NOT_IN });
        else if (old === null || !core) keep({ key, text: null, says: NOT_KNOWN });
        else keep({ key, text: core.Text.of(splitLines(old)) });
        return;
      }
      keep({ key, text: null, says: NOT_KNOWN, again: true });
    })().catch(() => keep({ key, text: null, says: NOT_KNOWN, again: true }));
    return () => { here = false; };
  }, [ready, front, head, from, status]);

  /** One file against the last commit, as it is on disk. */
  const compare = useCallback(async (path: string, name?: string): Promise<Compared> => {
    const p = await patchFor(path, name), part = p.now ?? p.gone;
    if (!part) return (await committed(path)) ? { rows: [], title: "No changes since your last commit" } : { rows: [], title: "Not in your last commit", note: "Git leaves this file out, so there is nothing to compare it with." };
    if (part.binary) return { rows: [], title: "Its lines can't be compared", note: "It is not text now, or was not in the last commit." };
    if ((p.now && p.gone) || (p.now && breaksChanged(p.now))) {
      const text = await fsx.read(path), old = textBefore(text, p);
      if (old !== null && old !== "new") {
        const rows = collapse(diffLines(old, text));
        return rows.length ? { rows } : { rows, title: "Only the line breaks changed", note: "Every line reads as it did in the last commit." };
      }
    }
    const rows = rowsOf(part);
    if (part.cut) return { rows, note: "This change is very long, so only its first part is shown." };
    if (rows.length) return { rows };
    return part.renamed ? { rows, title: "Only its name changed", ...(name ? { note: `It was ${name}.` } : {}) }
      : part.mode ? { rows, title: "Only its permissions changed" }
      : { rows, title: part.deleted ? "The file was empty" : "The file is new and empty" };
  }, []);

  /** Where the first change of `f` is, or undefined: then the file opens where the person last was. */
  const placeOf = useCallback(async (f: ChangedFile): Promise<number | undefined> => {
    if (f.noLines || f.kind === "new") return undefined;
    try { const p = await patchFor(f.path, f.from); return firstLine(p.now); } catch { return undefined; }
  }, []);

  const [handing, setHanding] = useState(false);
  /** The question and the patch go to the Agent's own box, where the person reads and sends them. */
  const review = useCallback(async (): Promise<void> => {
    const mine = turn.current;
    setHanding(true);
    try {
      const d = await mini.git.diff({ base: "HEAD", includeUntracked: true, paths: reviewPaths(files) });
      if (mine !== turn.current) return;
      const ask = reviewAsk(d.patch ?? "", files);
      if (!ask) { mini.ui.toast("There is nothing left to review"); void refresh(); return; }
      setShown(false);
      await mini.intents.send(ask); // what went wrong there, Mini has said itself
    } catch (e) {
      if (mine === turn.current) mini.ui.toastError(`Could not hand the changes to the Agent. ${explain(e)}`);
    } finally { setHanding(false); }
  }, [files, refresh]);

  const clear = useRef(onShow); clear.current = onShow;
  const show = useCallback(() => { if (!asksRef.current) return; clear.current(); was.current = true; setShown(true); void refresh(); }, [refresh]);
  const close = useCallback(() => setShown(false), []);
  useEffect(() => { if (other) setShown(false); }, [other]);
  useEffect(() => {
    if (!asks) return;
    // By the key's place, since Option changes the letter it types on a Mac (as Format document does).
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || !(e.code === "KeyG" || (!e.code && e.key.toLowerCase() === "g"))) return;
      e.preventDefault();
      if (!e.repeat) show();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [asks, show]);

  return {
    /** The switch is on, the folder can be read and there is a last commit. */
    ready,
    /** Whether More offers the list: also where only the person's yes is missing. */
    offered: asks && look.why?.kind !== "never",
    shown: shown && asks, show, close, refresh,
    branch: status?.branch ?? null, head, files, counted: !!diff, why: asks ? look.why : undefined,
    compare, placeOf, review, handing,
    /** The last commit's text of an open file: undefined until it is known, null when there is none. */
    bases: { on: ready, version, get: (path: string): Text | null | undefined => bases.current.get(path)?.text, says: (path: string): string | undefined => bases.current.get(path)?.says },
  };
}
export type GitChanges = ReturnType<typeof useGitChanges>;
