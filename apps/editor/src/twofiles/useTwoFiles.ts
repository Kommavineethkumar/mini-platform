// Keep a second file in view (Labs, `labsTwoFiles`): which file is kept beside the one being edited, its text, and whether
// there is room for it. A kept file that is also open as a tab shows that tab's own text, edits not saved yet included; any
// other is read from the folder and read again when the folder changes. Nothing here writes to a file: the kept side is for
// reading, and Swap opens it in the editor the usual way. With the switch off nothing is read, listened to or shown.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { BESIDE_MIN } from "../beside/model";
import { loadedEditorCore, loadEditorCore } from "../editorCoreLazy";
import { explain, fsx, isNotText } from "../files";
import { useLabSwitch } from "../labSwitch";
import { basename, dirname, looksBinary, MAX_OPEN_BYTES } from "../paths";
import { fileIn, isDraft, readTwo, type Trouble, type TwoKept, withFile } from "./model";

const KEY = "mini.editor.twofiles.v1";
const store = () => { try { return mini.kv; } catch { return undefined; } };
const workspace = (): string => { try { return mini.context.workspace; } catch { return ""; } };

interface OpenTab { path: string; name: string; kind: "text" | "binary" | "large"; note?: string; dirty: boolean; unavailable?: boolean }
/** The kept file as read from the folder. `doc` stays when a later read fails, so the text is not taken off the screen. */
interface OnDisk { path: string; doc?: Text; mtime?: number; trouble?: Trouble; why?: string }

export interface SecondFile { path: string; name: string; unsaved: boolean; doc?: Text; trouble?: Trouble; why?: string }

export interface TwoFiles {
  /** The switch is on, so the ways to keep a file are offered. */
  on: boolean;
  /** There is room for two sides. */
  wide: boolean;
  /** The kept file's path, shown or not. */
  path: string | null;
  name: string;
  /** The kept file as it shows now, or null when it does not. */
  second: SecondFile | null;
  /** The folder to follow for a kept file that is not open as a tab. */
  folder: string[];
  part: number;
  setPart(part: number, keep: boolean): void;
  keep(path: string): void;
  close(): void;
  /** A draft became a file: the kept side stays with it. */
  renamed(from: string, to: string): void;
  /** Look at the kept file again (the folder changed, or the Editor is back in front). */
  check(): void;
  /** The text in front was edited: the kept side follows when it is the same file. */
  edited(): void;
  onEdit(fn: () => void): () => void;
  /** The newest text of the kept file. */
  text(): Text | undefined;
  /** The first line in sight, kept for each file while it is not on that side. */
  tops: Map<string, number>;
  /** The kept file becomes the one being edited, and the edited one takes its place. `open` is the Editor's own. */
  swap(open: (path: string) => Promise<string>): Promise<void>;
}

/** The place at the top of what a view shows. */
export function topOf(v: EditorView): number {
  try { return v.lineBlockAtHeight(Math.max(0, v.scrollDOM.scrollTop - v.documentPadding.top)).from; } catch { return 0; }
}

export function useTwoFiles({ area, tabs, taken, view, active, docOf }: {
  /** The element that holds the text, whose width decides whether two sides fit. */
  area: RefObject<HTMLElement>;
  tabs: readonly OpenTab[]; taken: boolean; view: RefObject<EditorView>; active: RefObject<string | null>;
  /** The text of an open tab, as it is this instant. */
  docOf(path: string): Text | undefined;
}): TwoFiles {
  const on = useLabSwitch("labsTwoFiles");
  const [wide, setWide] = useState(false);
  const [path, paintPath] = useState<string | null>(null);
  const [part, paintPart] = useState(0.5);
  const [disk, setDisk] = useState<OnDisk | null>(null);
  const kept = useRef<TwoKept>({ part: 0.5, files: [] });
  const pathRef = useRef<string | null>(null), diskRef = useRef(disk), tabsRef = useRef(tabs), takenRef = useRef(taken), wideRef = useRef(wide), docRef = useRef(docOf);
  diskRef.current = disk; tabsRef.current = tabs; takenRef.current = taken; wideRef.current = wide; docRef.current = docOf;
  /** Counts the reads and what ends them (another file, another workspace, the switch), so a late answer is dropped. */
  const turn = useRef(0);
  const listeners = useRef(new Set<() => void>());
  const tops = useRef(new Map<string, number>()).current;

  const setPath = useCallback((next: string | null) => { if (pathRef.current !== next) { turn.current++; setDisk(null); } pathRef.current = next; paintPath(next); }, []);
  // Best effort: a choice that could not be kept still holds until the Editor closes.
  const put = useCallback((next: TwoKept) => { kept.current = next; void store()?.set(KEY, next).catch(() => {}); }, []);

  useEffect(() => {
    if (!on) return;
    let gone = false;
    void store()?.get(KEY).then((v) => {
      if (gone) return;
      const was = readTwo(v);
      paintPart(was.part);
      if (pathRef.current !== null) { put(withFile(was, workspace(), pathRef.current)); return; } // kept while it was read: the newer choice
      kept.current = was;
      setPath(fileIn(was, workspace()));
    }).catch(() => {});
    // The kept file belongs to its workspace: another one shows its own, or none.
    const offCtx = mini.on("context", (ctx) => { tops.clear(); setPath(fileIn(kept.current, ctx?.workspace ?? workspace())); });
    const el = area.current;
    const measure = (w: number) => setWide(w >= BESIDE_MIN);
    if (el) measure(el.clientWidth);
    const ro = new ResizeObserver(([e]) => { if (e) measure(e.contentRect.width); });
    if (el) ro.observe(el);
    // The switch goes off: nothing is kept in sight, and turned on again it comes back from what was remembered.
    return () => { gone = true; offCtx(); ro.disconnect(); setPath(null); setWide(false); };
  }, [on, area, put, setPath, tops]);

  const tab = path ? tabs.find((t) => t.path === path) : undefined;

  const read = useCallback(async (again: boolean) => {
    const p = pathRef.current;
    if (!p || isDraft(p) || takenRef.current || !wideRef.current || tabsRef.current.some((t) => t.path === p)) return;
    const mine = ++turn.current, here = () => mine === turn.current && pathRef.current === p;
    const was = diskRef.current?.path === p ? diskRef.current : null;
    const trouble = (t: Trouble, why?: string) => { if (here()) setDisk({ path: p, ...(t !== "binary" && t !== "large" && was?.doc ? { doc: was.doc } : {}), trouble: t, ...(why ? { why } : {}) }); };
    try {
      const st = await fsx.stat(p);
      if (!here()) return;
      if (st.exists === false) { trouble("gone"); return; }
      if (st.kind === "dir") { trouble("folder"); return; }
      if (again && was?.doc && !was.trouble && was.mtime === st.mtime) return;
      if (st.size > MAX_OPEN_BYTES) { trouble("large", `It is ${(st.size / 1048576).toFixed(1)} MB. The limit is ${MAX_OPEN_BYTES / 1048576} MB.`); return; }
      const text = await fsx.read(p), core = await loadEditorCore();
      if (!here()) return;
      if (looksBinary(text)) { trouble("binary"); return; }
      const doc = core.Text.of(text.split(/\r\n?|\n/));
      setDisk({ path: p, doc: was?.doc?.eq(doc) ? was.doc : doc, mtime: st.mtime });
    } catch (e) {
      if (isNotText(e)) trouble("binary"); else if ((e as { code?: unknown } | null)?.code === "not_found") trouble("gone"); else trouble("unread", explain(e));
    }
  }, []);
  // Read when it is chosen, when its tab closes, when there is room for it and when the folder is given back.
  const open = !!tab;
  useEffect(() => { if (on && path && !open) void read(false); }, [on, path, open, wide, taken, read]);
  // A draft lives only in its tab: closed, there is nothing left to keep.
  useEffect(() => { if (path && isDraft(path) && !open) setPath(null); }, [path, open, setPath]);

  const text = useCallback((): Text | undefined => {
    const p = pathRef.current;
    if (!p) return undefined;
    const t = tabsRef.current.find((x) => x.path === p);
    if (t) return t.kind === "text" ? docRef.current(p) : undefined;
    return diskRef.current?.path === p ? diskRef.current.doc : undefined;
  }, []);

  const keep = useCallback((p: string) => {
    setPath(p);
    put(withFile(kept.current, workspace(), p));
    if (!wideRef.current) mini.ui.toast(`${tabsRef.current.find((t) => t.path === p)?.name ?? basename(p)} shows beside when the Editor is wider`);
  }, [put, setPath]);
  const close = useCallback(() => { setPath(null); put(withFile(kept.current, workspace(), null)); }, [put, setPath]);
  const renamed = useCallback((from: string, to: string) => { if (pathRef.current === from) { setPath(to); put(withFile(kept.current, workspace(), to)); } }, [put, setPath]);
  const setPart = useCallback((next: number, keepIt: boolean) => { paintPart(next); if (keepIt) put({ ...kept.current, part: next }); }, [put]);
  const check = useCallback(() => { if (pathRef.current) void read(true); }, [read]);
  const edited = useCallback(() => { if (pathRef.current && pathRef.current === active.current) for (const fn of listeners.current) fn(); }, [active]);
  const onEdit = useCallback((fn: () => void) => { listeners.current.add(fn); return () => { listeners.current.delete(fn); }; }, []);
  const swap = useCallback(async (openFile: (path: string) => Promise<string>) => {
    const to = pathRef.current, from = active.current, v = view.current;
    if (!to || to === from) return;
    if (from && v) tops.set(from, topOf(v));
    // Refused (gone, no access): the Editor has said why, and both files stay where they are.
    try { await openFile(to); } catch { return; }
    if (active.current !== to || pathRef.current !== to) return; // something else was chosen meanwhile
    const top = tops.get(to) ?? 0;
    if (from) keep(from); else close();
    requestAnimationFrame(() => {
      const now = view.current, core = loadedEditorCore();
      if (!now || !core || active.current !== to) return;
      now.dispatch({ effects: core.EditorView.scrollIntoView(Math.min(top, now.state.doc.length), { y: "start", yMargin: 0 }) });
    });
  }, [active, view, tops, keep, close]);

  const second = useMemo((): SecondFile | null => {
    if (!on || !wide || !path) return null;
    const name = tab?.name ?? basename(path);
    if (tab) return tab.kind === "text" ? { path, name, unsaved: tab.dirty } : { path, name, unsaved: false, trouble: tab.kind, ...(tab.note ? { why: tab.note } : {}) };
    const d = disk?.path === path ? disk : null;
    const trouble = taken ? "taken" : d?.trouble;
    return { path, name, unsaved: false, ...(d?.doc ? { doc: d.doc } : {}), ...(trouble ? { trouble } : {}), ...(d?.why ? { why: d.why } : {}) };
  }, [on, wide, path, tab, disk, taken]);
  const folder = useMemo(() => (path && !open && !isDraft(path) ? [dirname(path)] : []), [path, open]);

  return { on, wide, path, name: tab?.name ?? basename(path ?? ""), second, folder, part, setPart, keep, close, renamed, check, edited, onEdit, text, tops, swap };
}
