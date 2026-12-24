// Tidy a file the way your project does (Labs, `labsFormat`), the Editor's half: which formatter the file in front has, the
// question before one runs for the first time in a project, Shift+Alt+F, and "Format when I save". The search, the host calls and
// the reading of answers load when the switch is on; with it off this holds one boolean and asks nothing.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { platformKind } from "@mini/kit";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import { extname } from "../paths";
import type { Found, Ready } from "./desk";
import type { Allowed, Trouble } from "./model";

const load = () => Promise.all([import("./desk"), import("./model"), import("./tools")]).then(([desk, model, tools]) => ({ desk, model, tools }));
type Parts = Awaited<ReturnType<typeof load>>;

interface OpenTab { path: string; name: string; kind: string; draft?: boolean; external?: boolean; unavailable?: boolean }
/** What this needs of the Editor (App.tsx). */
export interface FormatHost {
  view: RefObject<EditorView>;
  front: RefObject<string | null>;
  tabs: RefObject<OpenTab[]>;
  states: RefObject<Map<string, EditorState>>;
  taken(): boolean;
  /** Mini's own layout for this file (JSON), when there is one. */
  own(): boolean;
  /** Say above the text why nothing was formatted. */
  tell(line: string | null): void;
}
/** Why a file is as it was written, for the bar. */
export interface Held { line: string; at?: number }
/** The question before a program runs in a project for the first time. `before`: what the person was about to do. */
export interface Asked { path: string; found: Ready; before: "format" | "save" }

export interface Format {
  on: boolean;
  /** For the file in front; null while it is not known yet, or there is nothing to say. */
  found: Exclude<Found, { kind: "none" }> | null;
  name: string;
  why: string;
  busy: boolean;
  held: Held | null;
  asked: Asked | null;
  /** Format the file in front. */
  now(): void;
  /** Before a Save the person pressed: null when there is nothing to wait for. Otherwise why the file stays as it was written, or null. */
  beforeSave(path: string): Promise<string | null> | null;
  /** Look again which formatter there is. */
  look(): void;
  answer(yes: boolean): void;
  /** The person said yes to it in the question about the project's checkers (../checks/CheckAsk.tsx). */
  allow(): Promise<void>;
  setOnSave(on: boolean): void;
  setMine(on: boolean): void;
  stop(): void;
  /** "Only the lines I changed" can be told here: the file is in a git repository. */
  git: boolean;
  add(): { line: string; code: boolean } | null;
}

/** `front`: the file in front when it is text; `rev` counts saves, so a changed settings file is seen. */
export function useFormat(host: FormatHost, front: string | null, rev: number): Format {
  const on = useLabSwitch("labsFormat");
  const now = useRef(host); now.current = host;
  const live = useRef(on); live.current = on;
  const parts = useRef<Parts>();
  /** Counts up when what is on the way no longer counts: another workspace, or the switch off. */
  const turn = useRef(0);
  const [found, setFound] = useState<{ path: string; is: Found } | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map());
  const [asked, setAsked] = useState<Asked | null>(null);
  /** For each folder a formatter may run in, whether git knows it. Asked once, before its menu is opened. */
  const [git, setGit] = useState<ReadonlyMap<string, boolean>>(new Map()), gitRef = useRef(git);
  gitRef.current = git;
  const foundRef = useRef(found), askedRef = useRef(asked);
  foundRef.current = found; askedRef.current = asked;

  const api = useMemo(() => {
    const running = new Map<string, Promise<string | null>>();
    const ready = async () => (parts.current ??= await load());
    const ws = () => mini.context.workspace;
    const stateOf = (path: string): EditorState | undefined => { const h = now.current; return h.front.current === path && h.view.current ? h.view.current.state : h.states.current?.get(path); };
    const tabOf = (path: string) => now.current.tabs.current?.find((t) => t.path === path);
    const note = (path: string, why: Held | null) => setHeld((m) => { if (!why && !m.has(path)) return m; const n = new Map(m); if (why) n.set(path, why); else n.delete(path); return n; });
    const see = (path: string, is: Found) => {
      if (now.current.front.current !== path) return;
      setFound({ path, is });
      if (is.kind !== "ready" || !is.yes || gitRef.current.has(is.folder)) return;
      const mine = turn.current;
      void parts.current?.desk.before(is, path).then((b) => { if (mine === turn.current) setGit((m) => new Map(m).set(is.folder, b.kind !== "no-git")); });
    };

    /**
     * One run over one file. The answer is null when it went well or changed nothing, else why the text is as it was. What was
     * typed meanwhile is never written over: then the answer is left out.
     */
    const run = async (p: Parts, f: Ready, path: string, wait: number, own: { said: boolean; /** The Save did not wait any longer: an answer that still comes is not used. */ over?: boolean }): Promise<string | null> => {
      const mine = turn.current, tab = tabOf(path), start = stateOf(path)?.doc;
      if (!tab || !start) return null;
      const name = tab.name, tool = p.tools.TOOL_NAME[f.chosen.tool];
      const hold = (line: string, at?: number) => { if (mine === turn.current) note(path, { line, ...(at ? { at } : {}) }); return line; };
      const no = (why: Trouble) => hold(p.model.troubleWords(f.chosen.tool, name, why), why.kind === "mistake" ? why.line : undefined);
      if (start.length > p.model.MOST_CHARS) return no({ kind: "large" });
      const text = start.toString();
      let was: string | null = null;
      if (f.yes?.mine) {
        const b = await p.desk.before(f, path);
        if (b.kind === "unknown") return hold(`What you changed in ${name} since the last commit can't be told, so it was left as it is.`);
        if (b.kind === "text") was = b.text;
      }
      const r = await p.desk.format(f, path, text, wait);
      if (mine !== turn.current || !live.current || own.over) return null;
      if (!r.ok) return no(r.why);
      const h = now.current, core = loadedEditorCore(), state = stateOf(path);
      if (!core || !state || !tabOf(path)) return null;
      if (!state.doc.eq(start)) return hold(`${name} changed while ${tool} was working, so its answer was left out.`);
      const lines = text.split("\n"), next = r.text.split("\n");
      const chosen = was === null ? p.model.allParts(lines, next) : p.model.onlyMine(p.model.partsOf(lines, next, p.model.BY_INDENT.has(extname(name))), was.split("\n"), lines);
      const edits = p.model.editsFor(text, chosen);
      if (edits.length) {
        const spec = core.layOut(state, edits), v = h.front.current === path ? h.view.current : null;
        if (v) v.dispatch(spec); else h.states.current?.set(path, state.update(spec).state);
      }
      note(path, null);
      if (own.said) mini.ui.toast(edits.length ? `Formatted ${name} with ${tool}` : was === null ? `${name} is already formatted` : `The lines you changed in ${name} are already formatted`);
      return null;
    };
    /** One at a time for a file: whoever asks again waits for the same answer. */
    const once = (path: string, work: () => Promise<string | null>): Promise<string | null> => {
      const had = running.get(path);
      if (had) return had;
      const draw = () => setBusy(new Set(running.keys()));
      const job = work().finally(() => { running.delete(path); draw(); });
      running.set(path, job); draw();
      return job;
    };

    return {
      look: (path: string | null): void => {
        if (!live.current || !path || path.startsWith("draft:") || now.current.taken()) return;
        const mine = turn.current;
        void ready().then((p) => p.desk.find(ws(), path)).then((is) => { if (mine === turn.current && live.current) see(path, is); }, () => { /* the next look tries again */ });
      },
      now: async (): Promise<void> => {
        const h = now.current, path = h.front.current, tab = path ? tabOf(path) : undefined;
        if (!path || !tab || tab.kind !== "text" || running.has(path)) return;
        h.tell(null);
        if (tab.draft || tab.unavailable) { if (!h.own()) mini.ui.toast("Save this as a file first, so Mini can see which project it is in"); return; }
        if (h.taken()) return;
        const mine = turn.current;
        let p: Parts, is: Found;
        try { p = await ready(); is = await p.desk.find(ws(), path); } catch { h.tell("Could not look for this project's formatter. Try again."); return; }
        if (mine !== turn.current || !live.current || now.current.front.current !== path) return;
        see(path, is);
        if (is.kind === "none") { if (!h.own()) mini.ui.toast(`This project names no formatter for ${tab.name}`); return; }
        const tool = p.tools.TOOL_NAME[is.chosen.tool];
        if (is.kind === "refused") { if (!h.own()) h.tell(is.line); return; }
        if (is.kind === "missing") {
          const how = p.tools.howToAdd(is.chosen, os());
          if (!h.own()) h.tell(`${tool}, ${p.tools.whyWords(is.chosen)}, ${is.outside ? "is in a folder outside this workspace, so Mini does not run it." : `is not installed. ${how.code ? `To add it, run in a terminal: ${how.line}` : how.line}`}`);
          return;
        }
        if (!is.yes) { setAsked({ path, found: is, before: "format" }); return; }
        const f = is, line = await once(path, () => run(p, f, path, p.model.ASKED_WAIT_MS, { said: true }));
        if (line && mine === turn.current) now.current.tell(`${line} Nothing was changed.`);
      },
      beforeSave: (path: string): Promise<string | null> | null => {
        const tab = tabOf(path);
        if (!live.current || !tab || tab.kind !== "text" || tab.draft || tab.unavailable || tab.external || now.current.taken()) return null;
        return (async () => {
          const mine = turn.current;
          let limit: ReturnType<typeof setTimeout> | undefined;
          try {
            const p = await ready();
            if (!(await p.desk.allowedIn(ws())).some((a) => a.onSave)) return null;
            const is = await p.desk.find(ws(), path);
            if (mine !== turn.current || !live.current) return null;
            see(path, is);
            if (is.kind !== "ready" || !is.yes?.onSave) return null;
            // The host ends the program at the limit; this is for a host that does not answer.
            const own = { said: false, over: false }, words = p.model.troubleWords(is.chosen.tool, tab.name, { kind: "slow" });
            const slow = new Promise<string>((ok) => { limit = setTimeout(() => { own.over = true; note(path, { line: words }); ok(words); }, p.model.SAVE_WAIT_MS + 500); });
            const line = await Promise.race([once(path, () => run(p, is, path, p.model.SAVE_WAIT_MS, own)), slow]);
            return mine === turn.current ? line : null;
          } catch { return null; /* the Save goes on */ } finally { clearTimeout(limit); }
        })();
      },
      answer: async (yes: boolean): Promise<void> => {
        const a = askedRef.current, mine = turn.current;
        setAsked(null);
        now.current.view.current?.focus();
        if (!a || !yes) return;
        const p = await ready(), is = await p.desk.find(ws(), a.path).catch((): Found => ({ kind: "none" }));
        if (mine !== turn.current || !live.current) return;
        // The yes was for the program that was shown. If another one stands there now, it is asked about in its turn.
        if (is.kind !== "ready" || is.folder !== a.found.folder || is.program !== a.found.program || is.whose !== a.found.whose) { see(a.path, is); if (is.kind === "ready") setAsked({ ...a, found: is }); return; }
        const kept: Allowed = { folder: is.folder, tool: is.chosen.tool, whose: is.whose, program: is.program, at: Date.now(), ...(a.before === "save" ? { onSave: true } : {}) };
        try { await p.desk.allow(ws(), is, kept, kept.at); } catch { mini.ui.toastError("Your answer could not be kept, so nothing was run. Try again."); return; }
        see(a.path, { ...is, yes: kept });
        if (a.before === "format" && now.current.front.current === a.path) await api.now();
      },
      allow: async (): Promise<void> => {
        const f = foundRef.current, mine = turn.current;
        if (f?.is.kind !== "ready" || f.is.yes) return;
        const p = await ready(), at = Date.now();
        try { await p.desk.allow(ws(), f.is, {}, at); } catch { return; } // it asks again when it is wanted
        if (mine === turn.current) see(f.path, { ...f.is, yes: { folder: f.is.folder, tool: f.is.chosen.tool, whose: f.is.whose, program: f.is.program, at } });
      },
      choose: async (more: Pick<Allowed, "onSave" | "mine">): Promise<void> => {
        const f = foundRef.current;
        if (f?.is.kind !== "ready") return;
        const is = f.is;
        if (!is.yes) { setAsked({ path: f.path, found: is, before: "save" }); return; }
        const next: Allowed = { ...is.yes, ...more };
        see(f.path, { ...is, yes: next });
        const p = await ready();
        try { await p.desk.allow(ws(), is, next, next.at); } catch { see(f.path, is); mini.ui.toastError("That could not be kept. Try again."); }
      },
      stop: async (): Promise<void> => {
        const f = foundRef.current;
        if (f?.is.kind !== "ready" || !f.is.yes) return;
        const { yes: _yes, ...rest } = f.is, p = await ready();
        try { await p.desk.takeBack(ws(), rest); } catch { mini.ui.toastError("That could not be changed. Try again."); return; }
        see(f.path, rest);
        mini.ui.toast(`${p.tools.TOOL_NAME[rest.chosen.tool]} will not run in this project until you allow it again`);
      },
      clear: () => { turn.current++; running.clear(); setFound(null); setBusy(new Set()); setHeld(new Map()); setGit(new Map()); setAsked(null); },
    };
  }, []);

  useEffect(() => {
    if (!on) return;
    const off = mini.on("context", () => api.clear());
    return () => { off(); api.clear(); };
  }, [on]);
  useEffect(() => { setAsked(null); if (on) api.look(front); }, [front, on, rev]);

  const is = on && found && found.path === front && found.is.kind !== "none" ? found.is : null, p = parts.current;
  return {
    on, found: is, busy: !!front && busy.has(front), held: (is && front && held.get(front)) || null, asked: on ? asked : null,
    name: is && p ? p.tools.TOOL_NAME[is.chosen.tool] : "", why: is && p ? p.tools.whyWords(is.chosen) : "",
    now: () => { void api.now(); }, beforeSave: on ? api.beforeSave : () => null, look: () => api.look(front),
    answer: (yes) => { void api.answer(yes); }, allow: api.allow, setOnSave: (onSave) => { void api.choose({ onSave }); }, setMine: (mine) => { void api.choose({ mine }); },
    stop: () => { void api.stop(); }, git: is?.kind === "ready" && git.get(is.folder) === true, add: () => (is && p ? p.tools.howToAdd(is.chosen, os()) : null),
  };
}
const os = (): "mac" | "windows" | "linux" => { const k = platformKind(); return k === "mac" || k === "windows" ? k : "linux"; };
