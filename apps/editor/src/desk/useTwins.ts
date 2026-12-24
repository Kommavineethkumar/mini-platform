// The same file in another project (./twins), the Editor's half. When a file comes to the front each other project is asked once whether it
// has it (a stat, no text). The other file is read only while the person compares with it; its unsaved text in one of the Editor's tabs,
// also one put aside, comes before what is on disk. The other file is never written: what is brought over is an edit of the file in front.
// Copying makes a new file, which the host refuses where one is. With the switch off nothing is asked, read or shown.
import type { Text, TransactionSpec } from "@codemirror/state";
import { type DeskProject, type ProjectDesk, usesCrlf } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { collapse, type DiffRow, diffLines } from "../diff";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx, isNotText } from "../files";
import { maySecret } from "../gitchanges/secrets";
import { basename, dirname, looksBinary, MAX_OPEN_BYTES, toHostPath } from "../paths";
import { noteSaved } from "../saved";
import { partWords, troubleTitle, type Twin, type TwinPart, type TwinTrouble, twinEdits, twinName, twinParts, twinPlaces } from "./twins";

/** What the file in front can be compared with: the other project, by its id. */
export type TwinBase = `twin:${string}`;
export const twinBase = (id: string): TwinBase => `twin:${id}`;
const idOf = (base: string | null): string | null => (base?.startsWith("twin:") ? base.slice(5) : null);
/** Projects drawn beside the Diff view's other choices; more of them are in a menu. */
const CHOICES = 2;
/** The button on "Copied to Trip"; the shell sends it back as `toast.action`. */
const OPEN = "Open";
/** Files whose answers are kept, so going back to one shows its choice at once while it is asked again. */
const KNOWN_MAX = 50;

export interface TwinsParts {
  word: ProjectDesk | null;
  workspace: { current: string };
  /** The file in front, when it is a text on disk. */
  front: string | null;
  /** What the Diff view compares with, or null while it does not show. */
  against: string | null;
  /** The folder was taken back: nothing is read or written. */
  taken: boolean;
  /** The text of an open file as it is this instant, whichever project's row of tabs it is in; and whether it differs from what was saved. */
  docOf(path: string): Text | undefined;
  edited(path: string): boolean;
  /** Take in what is being typed in a table. */
  takeIn(): void;
  /** Its lines end the Windows way. */
  crlf(path: string): boolean;
  change(path: string, spec: TransactionSpec): void;
  undo(): void;
  compare(base: TwinBase): void;
  openThere(project: DeskProject, path: string): void;
  /** A new file is in the folder. */
  made(path: string): void;
}

type State = "loading" | "same" | "differs" | "trouble";
export interface TwinDiff {
  twin: Twin;
  /** The project whose folder holds the file in front. */
  of: DeskProject;
  state: State;
  /** Why there is nothing to compare, in words. */
  trouble?: { title: string; sub?: string };
  /** The other text is the one in the Editor's own tab, not saved yet. */
  unsaved: boolean;
  /** Same lines, but the line breaks are of another kind. */
  breaks: boolean;
  rows: DiffRow[];
  parts: TwinPart[];
  bring(index: number): void;
  bringAll(): void;
  /** Takes back what was brought over last, or null once the text is another one than that left. */
  undo: (() => void) | null;
  /** The part the keyboard goes to once the rows are drawn again; the view that does it clears it. */
  landing: { current: number | null };
  /** What was just done, for who can't see it. */
  said: string;
  again(): void;
}

interface Read { path: string; text?: string; mtime?: number; trouble?: TwinTrouble; why?: string }
export interface TwinMenu { x: number; y: number; up?: boolean; copy: boolean }
const none: DiffRow[] = [], noParts: TwinPart[] = [], noTwins: Twin[] = [], noFolder: string[] = [];

export function useTwins(parts: TwinsParts) {
  const now = useRef(parts); now.current = parts;
  const { word, front, taken } = parts;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [menu, setMenu] = useState<TwinMenu | null>(null);
  /** What is at each place asked about, by the file it was asked for. "other": there, but nothing to compare with. */
  const known = useRef({ workspace: "", files: new Map<string, Map<string, "file" | "none" | "other">>() });
  if (known.current.workspace !== parts.workspace.current) known.current = { workspace: parts.workspace.current, files: new Map() };

  const at = useMemo(() => twinPlaces(word, front), [word, front]);
  const wanted = at?.places.map((t) => t.path).join("\n") ?? "";
  useEffect(() => {
    if (!front || !wanted || taken) return;
    let here = true;
    const mine = known.current;
    void Promise.all(wanted.split("\n").map(async (path): Promise<[string, "file" | "none" | "other"]> => {
      try {
        const st = await fsx.stat(path);
        return [path, st.exists === false ? "none" : st.kind === "file" && st.size <= MAX_OPEN_BYTES ? "file" : "other"];
      } catch (e) { return [path, (e as { code?: unknown } | null)?.code === "not_found" ? "none" : "other"]; }
    })).then((all) => {
      if (!here || mine !== known.current) return;
      mine.files.delete(front);
      mine.files.set(front, new Map(all));
      if (mine.files.size > KNOWN_MAX) for (const oldest of mine.files.keys()) { mine.files.delete(oldest); break; }
      redraw(undefined);
    });
    return () => { here = false; };
  }, [front, wanted, taken]);
  useEffect(() => setMenu(null), [front, word]);

  const found = front && !taken ? known.current.files.get(front) : undefined;
  const list = found && at ? at.places.filter((t) => found.get(t.path) === "file") : noTwins;
  // Only a file that is nowhere else is offered to copy, and never one that may hold passwords or keys.
  const lacking = found && at && front && !list.length && !maySecret(front) ? at.places.filter((t) => found.get(t.path) === "none" && !maySecret(t.path)) : noTwins;

  // ---------------------------------------------------------------- the comparison
  const id = idOf(parts.against), twin = (id && list.find((t) => t.project.id === id)) || null, other = twin?.path ?? null;
  const [read, paintRead] = useState<Read | null>(null);
  const readRef = useRef<Read | null>(null), otherRef = useRef(other); otherRef.current = other;
  const turn = useRef(0);
  const setRead = useCallback((r: Read | null) => { readRef.current = r; paintRead(r); }, []);
  /** Its text in the Editor's own tab, while that is not saved. */
  const ownDoc = other && parts.edited(other) ? parts.docOf(other) : undefined, unsaved = !!ownDoc;
  const look = useCallback(async (again: boolean) => {
    const path = otherRef.current, mine = ++turn.current;
    if (!path || now.current.taken || now.current.edited(path)) return;
    const was = readRef.current?.path === path ? readRef.current : null;
    const say = (r: Omit<Read, "path">) => { if (mine === turn.current && otherRef.current === path) setRead({ path, ...r }); };
    try {
      const st = await fsx.stat(path);
      if (st.exists === false) { say({ trouble: "gone" }); return; }
      if (st.kind === "dir") { say({ trouble: "folder" }); return; }
      if (st.size > MAX_OPEN_BYTES) { say({ trouble: "large", why: `It is ${(st.size / 1048576).toFixed(1)} MB. The limit is ${MAX_OPEN_BYTES / 1048576} MB.` }); return; }
      if (again && was?.text !== undefined && was.mtime === st.mtime) return;
      const text = await fsx.read(path);
      say(looksBinary(text) ? { trouble: "binary" } : { text, mtime: st.mtime });
    } catch (e) {
      if (isNotText(e)) say({ trouble: "binary" }); else if ((e as { code?: unknown } | null)?.code === "not_found") say({ trouble: "gone" }); else say({ trouble: "unread", why: explain(e) });
    }
  }, [setRead]);
  useEffect(() => { if (other && !unsaved && !taken) void look(false); }, [other, unsaved, taken, look]);
  /** The folder changed, or the Editor is back in front. */
  const check = useCallback(() => { if (otherRef.current) void look(true); }, [look]);

  const got = read?.path === other ? read : null;
  const ownText = useMemo(() => ownDoc?.toString(), [ownDoc]), theirs = other ? ownText ?? got?.text : undefined;
  const hereDoc = other && front ? parts.docOf(front) : undefined, ours = useMemo(() => hereDoc?.toString(), [hereDoc]);
  const { rows, differ } = useMemo(() => {
    if (ours === undefined || theirs === undefined) return { rows: none, differ: noParts };
    const all = diffLines(theirs, ours);
    return { rows: collapse(all), differ: twinParts(all) };
  }, [ours, theirs]);

  /** The texts as each press left them, newest last, with the part it was about: what Undo here may take back. */
  const brought = useRef<{ path: string; doc: Text; part: number }[]>([]);
  const landing = useRef<number | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => { brought.current = []; landing.current = null; setSaid(""); }, [front, other]);

  const put = (list: readonly TwinPart[], part: number, words: string) => {
    const core = loadedEditorCore(), p = now.current;
    if (!core || !front || !hereDoc || ours === undefined || theirs === undefined || !list.length) return;
    // Someone else changed the text since it was drawn: it is drawn again, and the press waits for another one.
    if (!p.docOf(front)?.eq(hereDoc)) { redraw(undefined); return; }
    landing.current = part;
    setSaid(words);
    p.change(front, { changes: twinEdits(ours, theirs, list), annotations: core.isolateHistory.of("full"), userEvent: "input.bring" });
    const doc = p.docOf(front);
    if (doc) brought.current.push({ path: front, doc, part });
    redraw(undefined);
  };
  const last = brought.current[brought.current.length - 1];
  const diff: TwinDiff | null = twin && at && other ? {
    twin, of: at.of, unsaved, rows, parts: differ, landing, said,
    state: theirs !== undefined ? (differ.length ? "differs" : "same") : got?.trouble ? "trouble" : "loading",
    ...(theirs === undefined && got?.trouble ? { trouble: { title: troubleTitle(got.trouble, basename(other), twinName(twin.project)), ...(got.why ? { sub: got.why } : {}) } } : {}),
    breaks: !!front && !differ.length && theirs !== undefined && usesCrlf(theirs) !== parts.crlf(front) && theirs.includes("\n") && !ownDoc,
    bring: (index) => { const part = differ[index]; if (part) put([part], index, `${partWords(part, twinName(twin.project)).done}.`); },
    bringAll: () => put(differ, 0, "Brought everything over."),
    undo: last && hereDoc && last.path === front && last.doc.eq(hereDoc) ? () => {
      brought.current.pop();
      landing.current = last.part;
      setSaid("Undone.");
      now.current.undo();
      redraw(undefined);
    } : null,
    again: () => { setRead(null); void look(false); },
  } : null;

  // ---------------------------------------------------------------- a copy in a project that lacks the file
  const copied = useRef<Twin | null>(null), copying = useRef(false), on = !!word;
  useEffect(() => {
    if (!on) return;
    return mini.on("command", (c) => {
      const to = copied.current;
      if (c.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== OPEN || !to) return;
      copied.current = null;
      now.current.openThere(to.project, to.path);
    });
  }, [on]);
  const copy = async (to: Twin): Promise<void> => {
    const p = now.current;
    p.takeIn();
    const from = p.front, doc = from ? p.docOf(from) : undefined, mine = known.current, there = twinName(to.project), name = basename(to.path);
    if (!from || !doc || p.taken || copying.current) return;
    const taken = () => { mine.files.get(from)?.set(to.path, "file"); if (mine === known.current) { redraw(undefined); mini.ui.toast(`${name} is already in ${there}, so nothing was copied`); } };
    // Deleted on disk, but its text is still in a tab: that one is not taken over.
    if (p.docOf(to.path)) { mini.ui.toast(`${name} is still open in the Editor for ${there}, so nothing was copied`); return; }
    copying.current = true;
    try {
      // The host's `create` makes the folders that are missing and refuses a name that is there, whenever it came to be there.
      await mini.cap("host.fs", "create", { path: toHostPath(to.path), content: p.crlf(from) ? doc.toString().replace(/\n/g, "\r\n") : doc.toString(), createDirs: true });
      noteSaved(to.path);
      if (mine !== known.current) return;
      mine.files.get(from)?.set(to.path, "file");
      now.current.made(to.path);
      copied.current = to;
      redraw(undefined);
      mini.ui.toast(`Copied to ${there}`, OPEN);
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === "conflict") taken(); else mini.ui.toastError(`Could not copy to ${there}. ${explain(e)}`);
    } finally { copying.current = false; }
  };

  // The one compared with is always among the choices drawn.
  const first = list.slice(0, CHOICES), choices = twin && !first.includes(twin) ? [...first.slice(0, CHOICES - 1), twin] : first;
  const folder = useMemo(() => (other ? [dirname(other)] : noFolder), [other]);
  return {
    /** The projects that have the file, and, when none has, the ones it can be copied to. */
    list, lacking, choices,
    diff, menu, setMenu, check, copy,
    /** The folder to follow while its file is compared with. */
    folder,
    compare: (t: Twin) => { setMenu(null); now.current.compare(twinBase(t.project.id)); },
    openThere: (t: Twin) => now.current.openThere(t.project, t.path),
    /** Mod+Z in the comparison takes back what was brought over there, and nothing the person can't see. */
    onKey: (e: KeyboardEvent) => {
      if (!diff || e.key.toLowerCase() !== "z" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      diff.undo?.();
    },
  };
}
export type Twins = ReturnType<typeof useTwins>;
