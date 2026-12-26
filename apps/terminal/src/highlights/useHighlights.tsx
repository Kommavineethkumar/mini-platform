// Highlights in the app: what is stored of them, the window that changes them, and the colours and alerts on the open terminals. Both the
// window and the work are loaded only when they are needed: with no highlight, nothing of this runs.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { ITheme } from "@xterm/xterm";
import type { LiveSession } from "../live";
import { changeKept, HIGHLIGHTS_KEY, readKept, readStarted, STARTED_KEY, withStarted, type Started } from "./keep";
import type { Rule } from "./model";
import type { Runtime } from "./runtime";

type Dialog = typeof import("./HighlightsDialogs").HighlightsDialogs;

export interface HighlightsDeps {
  live: () => ReadonlyMap<string, LiveSession>;
  /** Is this terminal on screen, with the person there? */
  looking: (id: string) => boolean;
  titleOf: (id: string) => string;
  /** The terminal in front, back to typing. */
  focus: () => void;
  /** The last lines of the terminal in front, without its secrets, and the colours it has. */
  yourLines: () => readonly string[] | null;
  theme: () => ITheme;
  profiles: readonly { id: string; name: string }[];
  save: (file: string, text: string) => void;
}
export interface HighlightsApp {
  state: "loading" | "ready" | "unavailable";
  rules: readonly Rule[];
  profiles: HighlightsDeps["profiles"];
  theme: ITheme;
  yourLines: readonly string[] | null;
  gone: { rule: Rule; at: number } | null;
  /** It took too long and is not used until it is changed. */
  isSlow(id: string): boolean;
  change(fn: (now: Rule[]) => Rule[]): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  undoRemove(): Promise<string | null>;
  reload(): Promise<void>;
  save: HighlightsDeps["save"];
  close(): void;
}
export interface Highlights {
  open(): void;
  /** This terminal is about to print. */
  touch(id: string): void;
  /** What is in front has changed. */
  looked(): void;
  /** A terminal was started from this profile. */
  started(id: string, profile: string): void;
  ui: ComponentChildren;
}
const words = (e: unknown) => (e instanceof Error && e.message ? e.message : "Mini could not save this. Try again.");

export function useHighlights(deps: HighlightsDeps): Highlights {
  const now = useRef(deps);
  now.current = deps;
  const [state, setState] = useState<HighlightsApp["state"]>("loading");
  const [rules, setRules] = useState<readonly Rule[]>([]);
  const [gone, setGone] = useState<HighlightsApp["gone"]>(null);
  const [View, setView] = useState<{ it: Dialog } | null>(null);
  const [seen, setSeen] = useState<{ lines: readonly string[] | null; theme: ITheme } | null>(null);
  const [, again] = useState(0);
  const alive = useRef(true), turn = useRef(0), line = useRef<Promise<unknown>>(Promise.resolve());
  const runtime = useRef<Runtime | null>(null), current = useRef<readonly Rule[]>([]), started = useRef<Started>({});

  const self = useMemo(() => {
    /** The rules as they are now, on every open terminal. */
    const apply = async () => {
      if (!runtime.current && current.current.some((r) => r.on)) {
        const m = await import("./runtime").catch(() => null);
        if (!m || !alive.current) return;
        runtime.current ??= new m.Runtime({
          live: () => now.current.live(), looking: (id) => now.current.looking(id), titleOf: (id) => now.current.titleOf(id), profileOf: (id) => started.current[id] ?? "default",
          slow: (r) => { mini.ui.toastError(`“${r.name}” took too long, so Terminal stopped looking for it. Change it in Highlights to use it again.`); again((n) => n + 1); },
        });
      }
      runtime.current?.set(current.current);
    };
    const take = (list: readonly Rule[]) => { const same = JSON.stringify(list) === JSON.stringify(current.current); current.current = list; setState("ready"); if (!same) { setRules(list); void apply(); } };
    const reload = async () => {
      const mine = ++turn.current;
      try { const list = readKept(await mini.kv.get<unknown>(HIGHLIGHTS_KEY)); if (alive.current && mine === turn.current) take(list); }
      catch { if (alive.current && mine === turn.current) setState((s) => (s === "ready" ? s : "unavailable")); }
    };
    /** One change at a time, each on what is stored when its turn comes. */
    const change = (fn: (now: Rule[]) => Rule[]): Promise<boolean> => {
      const go = line.current.then(async () => {
        try { const list = await changeKept(mini.kv, fn); turn.current++; if (alive.current) take(list); return true; }
        catch (e) { if (alive.current) mini.ui.toastError(words(e)); return false; }
      });
      line.current = go;
      return go;
    };
    const readBegun = async () => { try { started.current = { ...readStarted(await mini.kv.get<unknown>(STARTED_KEY)), ...started.current }; runtime.current?.set(current.current); } catch { /* each counts as one from the default shell */ } };
    return { reload, change, readBegun };
  }, []);

  useEffect(() => {
    alive.current = true;
    void self.readBegun(); void self.reload();
    const offs = [
      mini.on("context", () => { void self.reload(); }),
      mini.on("storage.changed", (e: unknown) => { if ((e as { key?: unknown } | undefined)?.key === HIGHLIGHTS_KEY) void self.reload(); }),
    ];
    return () => { alive.current = false; runtime.current?.stop(); runtime.current = null; for (const off of offs) (off as (() => void) | undefined)?.(); };
  }, [self]);

  const close = () => { setSeen(null); setGone(null); requestAnimationFrame(() => now.current.focus()); };
  const app: HighlightsApp | null = seen && {
    state, rules, gone, profiles: deps.profiles, theme: seen.theme, yourLines: seen.lines,
    isSlow: (id) => runtime.current?.engine.isSlow(id) ?? false,
    change: async (fn) => { const ok = await self.change(fn); if (ok) setGone(null); return ok; },
    remove: async (id) => {
      const at = current.current.findIndex((r) => r.id === id), rule = current.current[at];
      if (!rule || !(await self.change((l) => l.filter((r) => r.id !== id)))) return false;
      setGone({ rule, at });
      return true;
    },
    undoRemove: async () => {
      if (!gone || !(await self.change((l) => (l.some((r) => r.id === gone.rule.id) ? l : [...l.slice(0, gone.at), gone.rule, ...l.slice(gone.at)])))) return null;
      setGone(null);
      return gone.rule.id;
    },
    reload: self.reload, save: deps.save, close,
  };
  return {
    open: () => {
      setGone(null);
      setSeen({ lines: deps.yourLines(), theme: deps.theme() });
      if (state === "unavailable") void self.reload();
      if (!View) void import("./HighlightsDialogs").then((m) => { if (alive.current) setView({ it: m.HighlightsDialogs }); }, () => { setSeen(null); mini.ui.toastError("Highlights could not open. Try again."); });
    },
    touch: (id) => runtime.current?.touch(id),
    looked: () => runtime.current?.looked(),
    started: (id, profile) => {
      if (profile === "default") return;
      started.current = withStarted(started.current, id, profile);
      void mini.kv.get<unknown>(STARTED_KEY).then((raw) => mini.kv.set(STARTED_KEY, withStarted(readStarted(raw), id, profile))).catch(() => {});
    },
    ui: app && View ? <View.it app={app} /> : null,
  };
}
