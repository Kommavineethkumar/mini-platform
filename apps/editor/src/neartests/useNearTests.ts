// Between a file and its tests, the part that is there from the start: the key, the words of the row in the menus and whether the
// list shows. The rest loads with the first press (./desk.ts). Always there, since nothing of it shows before a press; the tests for
// what changed belong to Run and fix (Labs, `labsRun`).
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import type { Runnable } from "../run/model";
import { isCode, isTestFile } from "../scripts/testFiles";
import type { NearDesk } from "./desk";
import type { OtherSide } from "./find";
import type { From } from "./near";

export const NEAR_KEY = "Shift+Alt+T";
/** The words of the row, or null for a file that has no tests and is none. */
export const nearWords = (path: string): string | null => (!isCode(path) ? null : isTestFile(path) ? "Go to the code it tests" : "Go to its tests");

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
  desk(): Promise<NearDesk>;
  /** From the file in front, or from another one (`path`), to its tests or back. */
  go(path?: string): void;
  /** What Run… offers for the files changed since the last commit. */
  changedRuns(): Promise<Runnable[]>;
}

export function useNearTests(parts: NearParts, busy: boolean): NearTests {
  const now = useRef(parts); now.current = parts;
  const [panel, setPanel] = useState<NearPanelState | null>(null);
  const me = useMemo(() => {
    let made: Promise<NearDesk> | null = null;
    const desk = (): Promise<NearDesk> => (made ??= import("./desk").then((m) => m.makeNearDesk(() => now.current, setPanel), (e) => { made = null; throw e; }));
    const go = (path?: string): void => { void desk().then((d) => d.go(path), () => mini.ui.toastError("Could not load this part of the Editor. Try again.")); };
    return { desk, go, changedRuns: () => desk().then((d) => d.changedRuns()), leave: () => { void made?.then((d) => d.leave()); } };
  }, []);
  useEffect(() => { if (busy) me.leave(); }, [busy]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || !(e.code === "KeyT" || (!e.code && e.key.toLowerCase() === "t"))) return;
      e.preventDefault(); // on a Mac it would type a sign
      // Not under a question the Editor is asking, nor under another list.
      if (!e.repeat && !document.querySelector('[aria-modal="true"], .ed .qo, .ed .ed-commit')) me.go();
    };
    window.addEventListener("keydown", key, true);
    const away = mini.on("context", me.leave);
    return () => { window.removeEventListener("keydown", key, true); away(); };
  }, []);
  return { panel, ...me };
}
