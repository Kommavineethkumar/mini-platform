// Between a file and its tests, the Editor's half: the key, the row in the menus and the short list. Everything that looks for files
// loads with the first press (./near.ts). Always there, since nothing of it shows before a press; the tests for what changed belong to
// Run and fix (Labs, `labsRun`).
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { explain, fsx } from "../files";
import { basename } from "../paths";
import type { Runnable } from "../run/model";
import { isCode, isTestFile } from "../scripts/testFiles";
import type { From, Near } from "./near";
import type { OtherSide } from "./find";

export const NEAR_KEY = "Shift+Alt+T";
export const isNearKey = (e: KeyboardEvent): boolean => e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyT" || (!e.code && e.key.toLowerCase() === "t"));
/** The words of the row, or null for a file that has no tests and is none. */
export const nearWords = (path: string | null | undefined): string | null => (!path || !isCode(path) ? null : isTestFile(path) ? "Go to the code it tests" : "Go to its tests");

export interface NearParts {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  tabs: RefObject<{ path: string; kind: string; draft?: boolean }[]>;
  docOf(path: string): Text | undefined;
  openFile(path: string, at?: { line?: number; column?: number }): Promise<string>;
  /** Hand it to the Agent, prefilled and not sent. */
  ask(intent: { intent: string; data: { prompt: string } }, title: string): void;
  seq: RefObject<number>;
  turns: RefObject<number>;
  folderTaken(): boolean;
  clearWay(): void;
}
export interface NearPanelState { /** The file the person came from. */ from: From; side: OtherSide }
export interface NearTests {
  panel: NearPanelState | null;
  /** From the file in front, or from another one (`path`), to its tests or back. */
  go(path?: string): void;
  pick(path: string): void;
  close(): void;
  /** Ask the Agent for tests of these files. */
  write(paths: readonly string[]): void;
  /** What Run… offers for the files changed since the last commit. */
  changedRuns(): Promise<Runnable[]>;
  near(): Promise<Near>;
}

/** An answer that takes longer than this says it is looking. */
const SAY_MS = 700;

export function useNearTests(parts: NearParts, busy: boolean): NearTests {
  const now = useRef(parts); now.current = parts;
  const [panel, setPanel] = useState<NearPanelState | null>(null), panelRef = useRef(panel); panelRef.current = panel;
  const me = useMemo(() => {
    const p = () => now.current;
    let asked = 0, made: Promise<Near> | null = null;
    const key = () => `${p().seq.current}:${p().turns.current}:${p().folderTaken()}`;
    const near = (): Promise<Near> => (made ??= import("./near").then(({ makeNear }) => makeNear({ key, open: (path) => p().docOf(path)?.toString() }), (e) => { made = null; throw e; }));
    const open = async (path: string, line?: number) => { await p().openFile(path, line ? { line } : undefined).catch(() => {}); p().view.current?.focus(); };
    const failed = (e: unknown) => mini.ui.toastError(`The folder could not be looked through. ${explain(e)}`);
    const go = async (other?: string): Promise<void> => {
      const mine = ++asked, path = other ?? p().active.current, tab = p().tabs.current?.find((t) => t.path === path), v = p().view.current;
      if (!path || tab?.draft || (tab && tab.kind !== "text") || !isCode(path)) { if (!other) mini.ui.toast("This kind of file has no tests to go to"); return; }
      if (p().folderTaken()) { mini.ui.toast("The folder can't be read until access comes back"); return; }
      const at = key(), fits = () => mine === asked && key() === at;
      setPanel(null);
      const slow = setTimeout(() => { if (fits()) mini.ui.toast("Looking through the tests of this project…"); }, SAY_MS);
      try {
        const text = p().docOf(path)?.toString() ?? await fsx.read(path), line = v && p().active.current === path ? v.state.doc.lineAt(v.state.selection.main.head).number : 0;
        const from: From = { path, text, line }, went = await (await near()).go(from);
        if (!fits()) return;
        if ("go" in went) { await open(went.go.path, went.go.line); return; }
        p().clearWay();
        setPanel({ from, side: went.side });
      } catch (e) { if (fits()) failed(e); } finally { clearTimeout(slow); }
    };
    return {
      near, go: (path?: string) => void go(path),
      close: () => { asked++; setPanel(null); p().view.current?.focus(); },
      pick: (path: string) => {
        const was = panelRef.current, mine = ++asked;
        setPanel(null);
        if (was) void near().then((n) => n.landing(was.from, was.side.to, path)).catch(() => undefined).then((line) => { if (mine === asked) void open(path, line); });
      },
      write: (paths: readonly string[]) => {
        const at = key();
        setPanel(null);
        void near().then((n) => n.write(paths)).then((a) => { if (a && key() === at) p().ask(a, paths.length === 1 ? `Tests for ${basename(paths[0] ?? "")}` : "Tests for what you changed"); }).catch(failed);
      },
      changedRuns: async (): Promise<Runnable[]> => {
        if (p().folderTaken()) return [];
        const [n, { runsOf }] = await Promise.all([near(), import("./near")]), c = await n.changed();
        return c ? runsOf(c) : [];
      },
      leave: () => { asked++; setPanel(null); },
    };
  }, []);
  useEffect(() => { if (busy) me.leave(); }, [busy, me]);
  useEffect(() => mini.on("context", me.leave), [me]);
  const key = useCallback((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || !isNearKey(e)) return;
    e.preventDefault(); // on a Mac it would type a sign
    // Not under a question the Editor is asking, nor under another list.
    if (e.repeat || document.querySelector('[aria-modal="true"], .ed .qo, .ed .ed-commit')) return;
    me.go();
  }, [me]);
  useEffect(() => { window.addEventListener("keydown", key, true); return () => window.removeEventListener("keydown", key, true); }, [key]);
  return { panel, go: me.go, pick: me.pick, close: me.close, write: me.write, changedRuns: me.changedRuns, near: me.near };
}
