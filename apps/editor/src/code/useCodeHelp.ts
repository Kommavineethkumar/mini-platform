// Code help (Labs, `labsCode`), as the Editor sees it: one engine for this pane, made the first time a file is in front while the
// lab is on, told what is open, and taken down when the lab goes off. With the lab off nothing but this file is loaded.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Extension, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { type FsChange, mini } from "@mini/sdk";
import { fsx } from "../files";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import type { Note } from "../problems/list";
import type { ProgramProblems } from "../problems/useProblems";
import type { CodeEngine, CodeState, Exact, Question } from "./engine";

type Loaded = typeof import("./lazyCode");
export interface CodeTab { path: string; dirty: boolean }
export interface CodeHelpInput {
  view: RefObject<EditorView>; active: RefObject<string | null>;
  /** The file in front, when its text is what the pane shows; and every open file with a text. */
  front: string | null; tabs: readonly CodeTab[];
  /** The folder was taken back on Mini's map. */
  taken: boolean;
  docOf(path: string): Text | undefined; savedOf(path: string): Text | undefined;
  workspace(): string;
  onLink(href: string): void;
  /** Go to a place in another file. */
  onGo(path: string, line: number, column: number): void;
  /** The repair's key where nothing is wrong. */
  onNothing(): void;
  /** Hand a problem to the Agent: the intent, and the same as one message for a Mini with no app that takes it. */
  onAsk(kind: "explain" | "fix", intent: { intent: "ask.agent"; data: unknown }, prompt: string, title: string): void;
}
export interface CodeHelp {
  on: boolean;
  /** What the Editor itself draws from; the rest is the status button's own. */
  question: Question | null; off: boolean; engine: CodeEngine | null; ui: Loaded | null;
  problems: ProgramProblems;
  edited(): void;
  /** Resting on a name in the file in front says what it is. */
  explains(): boolean;
  /** For names/: who can answer about the file in front (engine.ts). */
  exact(): Exact | { why: string } | null;
  watched(folder: string, changes: readonly FsChange[]): void;
  /** Another workspace: every program ends before anything of the next one is read. */
  leave(): void;
}
type Seen = Pick<CodeState, "question" | "off"> & { watches: boolean };
const UNSEEN: Seen = { question: null, off: false, watches: false };

export function useCodeHelp(input: CodeHelpInput): CodeHelp {
  const on = useLabSwitch("labsCode");
  const now = useRef(input);
  now.current = input;
  const { front, tabs, taken } = input;
  const [ui, setUi] = useState<Loaded | null>(null), [engine, setEngine] = useState<CodeEngine | null>(null), [seen, setSeen] = useState<Seen>(UNSEEN);
  const engineRef = useRef<CodeEngine | null>(null), text = useRef<Extension | null>(null), resting = useRef<Extension | null>(null), visible = useRef(true), wanted = on && !taken;

  // Loaded with the first text in front, and taken down with the switch.
  const load = wanted && !!front;
  useEffect(() => {
    if (!load || engineRef.current) return;
    let gone = false;
    void import("./lazyCode").then((m) => {
      if (gone || engineRef.current) return;
      const e = new m.CodeEngine({
        programs: m.hostPrograms, consent: new m.ConsentStore(mini.kv), workspace: () => now.current.workspace(),
        view: () => (now.current.front && now.current.active.current === now.current.front ? now.current.view.current : null),
        read: (path) => fsx.read(path).catch(() => null), onLink: (href) => now.current.onLink(href),
      });
      text.current = m.codeExtension(e);
      resting.current = m.restingKeys(() => now.current.onNothing());
      engineRef.current = e;
      setUi(m); setEngine(e);
    }, () => { /* the next file tries again */ });
    return () => { gone = true; };
  }, [load, front]);
  useEffect(() => {
    if (wanted) return;
    engineRef.current?.leave();
    engineRef.current = null;
    setEngine(null); setSeen(UNSEEN);
  }, [wanted]);
  useEffect(() => () => { engineRef.current?.leave(); engineRef.current = null; }, []);

  /** What a language program watches gets the text half; a buffer that has it from before and no longer should, loses it. */
  const dress = useCallback(() => {
    const v = now.current.view.current, core = loadedEditorCore(), e = engineRef.current;
    if (v && core && now.current.front && now.current.active.current === now.current.front) core.fillCodeSlot(v, e?.watches ? text.current : e?.state().language ? resting.current : null);
  }, []);
  useEffect(() => {
    if (!engine) return;
    const look = () => {
      const { question, off } = engine.state(), { watches } = engine;
      setSeen((s) => (s.question === question && s.off === off && s.watches === watches ? s : { question, off, watches }));
      dress();
    };
    look();
    const offs = [engine.subscribe(look), engine.onFound(look)];
    return () => { for (const fn of offs) fn(); };
  }, [engine]);

  const follow = useCallback(() => {
    const { front: f, tabs: open } = now.current;
    engineRef.current?.follow(f, open.map((t) => ({ ...t, text: () => now.current.docOf(t.path), saved: () => now.current.savedOf(t.path) })), visible.current);
    dress();
  }, []);
  useEffect(follow, [engine, front, tabs]);
  useEffect(() => { dress(); }, [on, front]);
  useEffect(() => {
    if (!engine) return;
    const offs = [mini.on("visibility", (v) => { visible.current = !!v; follow(); if (v) engine.lookAgain(); })];
    const back = () => engine.lookAgain(), away = () => engine.leave();
    window.addEventListener("focus", back);
    window.addEventListener("pagehide", away);
    return () => { for (const fn of offs) fn(); window.removeEventListener("focus", back); window.removeEventListener("pagehide", away); };
  }, [engine]);

  const problems = useMemo<ProgramProblems>(() => ({
    on: seen.watches,
    list: (v) => engineRef.current?.problems(v) ?? [],
    subscribe: (fn) => engineRef.current?.onFound(fn) ?? (() => {}),
    offers: (v, p) => engineRef.current?.offers(v, p) ?? Promise.resolve([]),
    go: (note: Note) => { if (note.path) now.current.onGo(note.path, note.line, note.col); },
    ask: (v, p, kind) => {
      const at = engineRef.current?.problemAt(v, p);
      if (at && ui) now.current.onAsk(kind, ui.askProblemIntent(kind, at), ui.askProblemPrompt(kind, at), `${kind === "explain" ? "Explain" : "Fix"} line ${at.line} of ${at.path.slice(at.path.lastIndexOf("/") + 1)}`);
    },
  }), [seen.watches, ui, engine]);

  return {
    on, question: seen.question, off: seen.off, engine, ui, problems,
    explains: useCallback(() => engineRef.current?.explains() ?? false, []),
    exact: useCallback(() => engineRef.current?.exact() ?? null, []),
    edited: useCallback(() => engineRef.current?.edited(), []),
    watched: useCallback((folder: string, changes: readonly FsChange[]) => engineRef.current?.watched(folder, changes), []),
    leave: useCallback(() => engineRef.current?.leave(), []),
  };
}
