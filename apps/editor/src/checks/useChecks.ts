// "Check as I write" (Labs, `labsCheck`), the Editor's half: tells the desk (./desk.ts) what is typed, saved and looked at, and
// holds the question before the project's own programs run. The desk, the readers and the views load when the switch is on; with
// it off this holds one boolean and asks nothing. A run that starts or ends draws only the leaves that follow it, never the Editor.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { useLabSwitch } from "../labSwitch";
import type { Problem } from "../problems/list";
import type { CheckDesk, Doc, Known, Last, Stand } from "./desk";
import type { Said } from "./model";
import type { Checker } from "./tools";

const load = () => Promise.all([import("./desk"), import("./model"), import("./tools")]).then(([desk, model, tools]) => ({ desk, model, tools }));
export type CheckParts = Awaited<ReturnType<typeof load>>;

interface OpenTab { path: string; mtime: number; kind: string; draft?: boolean; external?: boolean; unavailable?: boolean }
/** What this needs of the Editor (App.tsx). */
export interface ChecksHost {
  view: RefObject<EditorView>;
  front: RefObject<string | null>;
  tabs: RefObject<OpenTab[]>;
  states: RefObject<Map<string, EditorState>>;
  saved: RefObject<Map<string, Text>>;
  crlf(path: string): boolean;
  taken(): boolean;
}
/** A command's own errors, to be told apart from what the checkers know (../run, ../runerrors). */
export interface RanSaid { command: string | null; /** When it began (ms). */ since: number; path: string; line: number; words: string }

export interface Checks {
  on: boolean;
  parts(): CheckParts | undefined;
  /** Goes with everything that is found, starts or ends. */
  subscribe(fn: () => void): () => void;
  /** The checkers of the file in front. */
  stands(): readonly Stand[];
  last(c: Checker): Last | undefined;
  problems(path: string, now: Text): Problem[];
  others(path: string | null): Map<string, Known[]>;
  /** A run's error is not said twice: a checker says the same, or looked since and it is gone. */
  covers(e: RanSaid): boolean;
  edited(): void;
  now(): void;
  /** Those the person was not asked about yet. */
  pending(): readonly Stand[];
  allow(list: readonly Stand[], on: boolean): Promise<void>;
  forget(path: string): void;
  asked: boolean;
  setAsked(on: boolean): void;
}

/** Host times come in seconds or milliseconds. */
const ms = (t: number): number => (t > 0 && t < 1e11 ? t * 1000 : t);
interface Battery { charging: boolean; level: number; addEventListener(name: string, fn: () => void): void; removeEventListener(name: string, fn: () => void): void }

/** `front`: the file in front when it is text in the workspace; `rev` counts saves. */
export function useChecks(host: ChecksHost, front: string | null, rev: number): Checks {
  const on = useLabSwitch("labsCheck");
  const now = useRef(host); now.current = host;
  const frontNow = useRef(front); frontNow.current = front;
  const live = useRef(on); live.current = on;
  const [asked, setAsked] = useState(false);
  const [up, setUp] = useState(false);
  const seenFront = useRef<string | null>(null), wasUp = useRef(false);
  const parts = useRef<CheckParts>(), desk = useRef<CheckDesk | null>(null), seen = useRef(true), low = useRef(false);
  const told = useMemo(() => {
    const fns = new Set<() => void>();
    return { tell: () => { for (const fn of [...fns]) fn(); }, subscribe: (fn: () => void) => { fns.add(fn); return () => { fns.delete(fn); }; } };
  }, []);

  useEffect(() => {
    if (!on) return;
    let gone = false, off = () => {}, battery: Battery | undefined;
    const power = () => { low.current = !!battery && !battery.charging && battery.level <= 0.2; if (!low.current) desk.current?.wake(); };
    const inWorkspace = (path: string | null) => { const t = path ? now.current.tabs.current?.find((x) => x.path === path) : undefined; return t && t.kind === "text" && !t.draft && !t.external && !t.unavailable ? t : undefined; };
    void load().then((p) => {
      if (gone) return;
      parts.current = p;
      const d = p.desk.makeCheckDesk({
        workspace: () => mini.context.workspace, taken: () => now.current.taken(), active: () => seen.current, low: () => low.current,
        front: () => frontNow.current,
        text: (path) => {
          const h = now.current, v = h.view.current, doc = h.front.current === path && v ? v.state.doc : h.states.current?.get(path)?.doc;
          return doc && inWorkspace(path) ? { doc: doc as unknown as Doc, crlf: h.crlf(path) } : null;
        },
        disk: (path) => { const t = inWorkspace(path), doc = now.current.saved.current?.get(path); return t && doc ? { doc: doc as unknown as Doc, mtime: ms(t.mtime) } : null; },
        open: () => (now.current.tabs.current ?? []).map((t) => t.path), changed: told.tell, now: () => Date.now(),
      });
      desk.current = d;
      off = mini.onActive?.((a) => { seen.current = a; if (a) d.wake(); }) ?? off;
      setUp(true);
    }, () => { /* the next time the switch goes on tries again */ });
    const away = mini.on("context", () => { desk.current?.clear(); setAsked(false); });
    void (navigator as unknown as { getBattery?: () => Promise<Battery> }).getBattery?.().then((b) => { if (gone) return; battery = b; for (const e of ["levelchange", "chargingchange"]) b.addEventListener(e, power); power(); }, () => {});
    return () => {
      gone = true; off(); away();
      for (const e of ["levelchange", "chargingchange"]) battery?.removeEventListener(e, power);
      desk.current?.close(); desk.current = null; seen.current = true; low.current = false;
      setUp(false); setAsked(false); told.tell();
    };
  }, [on, told]);

  // An open file that something else wrote (the Agent, a branch that was switched) counts like a save.
  const written = useRef(new Map<string, number>()), stamp = on ? (host.tabs.current ?? []).map((t) => `${t.path}\0${t.mtime}`).join("\n") : "";
  const was = useRef(rev);
  useEffect(() => {
    const times = new Map((now.current.tabs.current ?? []).filter((t) => !t.draft).map((t) => [t.path, t.mtime]));
    const saved = was.current !== rev || [...times].some(([p, m]) => (written.current.get(p) ?? m) !== m); was.current = rev; written.current = times;
    if (seenFront.current === front && !saved && up === wasUp.current) return; // only a tab came or went
    seenFront.current = front; wasUp.current = up;
    setAsked(false);
    if (!up || !front) return;
    const d = desk.current;
    void (saved ? d?.saved(front) : d?.front(front))?.catch(() => { /* a folder that can't be read: the next save looks again */ });
  }, [up, front, rev, stamp]);

  return useMemo<Checks>(() => ({
    on, asked, setAsked,
    parts: () => parts.current,
    subscribe: told.subscribe,
    stands: () => (frontNow.current ? desk.current?.stands(frontNow.current) ?? [] : []),
    last: (c) => desk.current?.last(c.tool),
    problems: (path, doc) => desk.current?.problems(path, doc as unknown as Doc) ?? [],
    others: (path) => desk.current?.others(path) ?? new Map(),
    covers: (e) => {
      const d = desk.current, p = parts.current;
      if (!d || !p) return false;
      const tool = p.model.toolOfRun(e.command, e.words);
      if (tool && d.answered(tool, e.path, e.since)) return true;
      const said: Said = { words: e.words, line: e.line };
      return d.findings(e.path).some((f) => p.model.sameProblem({ words: f.words, line: f.at.line }, said));
    },
    edited: () => { const path = frontNow.current; if (path && path === now.current.front.current) desk.current?.edited(path); },
    now: () => { const path = frontNow.current; if (path) desk.current?.now(path); },
    pending: () => (frontNow.current ? (desk.current?.stands(frontNow.current) ?? []).filter((s) => s.is === "unasked") : []),
    allow: async (list, yes) => {
      const d = desk.current, path = frontNow.current;
      if (!d || !list.length) return;
      try { await d.allow(list, yes, Date.now()); } catch { mini.ui.toastError("Your answer could not be kept, so nothing was run. Try again."); return; }
      if (path && live.current) await d.front(path).catch(() => {});
    },
    forget: (path) => desk.current?.forget(path),
  }), [on, asked, told]);
}
