// Command insights in the app: what is counted, what is stored of it, and the window that shows it (loaded the first time it is opened).
// App.tsx tells it of each command the history kept. It stores only while the person lets Terminal keep past commands.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { tidyPath } from "@mini/kit/src/nativePath";
import { debounce } from "../live";
import type { Snippet } from "../profiles";
import type { TermSettings } from "../settings";
import { Clock, INSIGHTS_KEY, InsightsRecord, read, type Run } from "./record";

type Dialog = typeof import("./InsightsDialog").InsightsDialog;

export interface InsightsDeps {
  settings: () => TermSettings;
  snippets: readonly Snippet[];
  /** The terminal in front as the window opens: its name, what puts a line at its prompt (never Enter), and whether a command runs in it. */
  target: () => { name: string; put: (command: string) => boolean; busy: () => boolean } | null;
  /** The form for a new snippet, with this in it. */
  saveSnippet: (command: string) => void;
  copy: (command: string) => Promise<void>;
  focus: () => void;
}
export interface InsightsApp {
  runs: readonly Run[];
  state: "loading" | "ready";
  /** Past commands are kept: the record outlives this session. */
  keeps: boolean;
  /** The shells tell Terminal when a command ends. */
  hears: boolean;
  /** The record could not be read or written: what is here lasts until Terminal closes. */
  trouble: boolean;
  gone: { runs: readonly Run[]; command: string | null } | null;
  snippets: readonly Snippet[];
  target: ReturnType<InsightsDeps["target"]>;
  /** Offers the person said no to, until Terminal closes. */
  no: ReadonlySet<string>;
  notNow(command: string): void;
  put(command: string): void;
  copy(command: string): Promise<void>;
  saveSnippet(command: string): void;
  drop(command: string | null): void;
  undo(): void;
  remember(): void;
  hear(): void;
  close(): void;
}
export interface Insights {
  open(): void;
  began(id: string, since: number | null): void;
  ended(id: string, ms: number | null): void;
  /** The shell says a command ended (`pty.command`), and the history kept its line. */
  finished(id: string, e: Readonly<Record<string, unknown>>): void;
  /** ... or did not: its time is not another command's. */
  passed(id: string): void;
  /** The person took a line out of the history: it goes here too. */
  forget(command: string): void;
  refresh(): void;
  ui: ComponentChildren;
}

export function useInsights(deps: InsightsDeps): Insights {
  const now = useRef(deps);
  now.current = deps;
  const [, setTick] = useState(0);
  const [View, setView] = useState<{ it: Dialog } | null>(null);
  const [opened, setOpened] = useState<{ target: InsightsApp["target"] } | null>(null);
  const [state, setState] = useState<InsightsApp["state"]>("ready");
  const [gone, setGone] = useState<InsightsApp["gone"]>(null);
  const [no, setNo] = useState<ReadonlySet<string>>(new Set());
  const shown = useRef(false);
  shown.current = !!opened;

  const self = useMemo(() => {
    const record = new InsightsRecord(), clock = new Clock();
    let alive = true, trouble = false, was = now.current.settings().persistHistory, line: Promise<unknown> = Promise.resolve();
    const keeps = () => now.current.settings().persistHistory;
    const show = () => { if (alive && shown.current) setTick((n) => n + 1); };
    /** One at a time, each on what is stored when its turn comes. */
    const next = (job: () => Promise<void>) => { line = line.then(job).then(() => { trouble = false; }, () => { trouble = true; }).then(show); return line; };
    const readIn = async () => { const stored = read(await mini.kv.get<unknown>(INSIGHTS_KEY)); if (keeps()) record.merge(stored, Date.now()); };
    const save = () => next(async () => {
      if (!keeps()) return;
      await readIn();
      if (!keeps()) return;
      const { value, done } = record.pack();
      await mini.kv.set(INSIGHTS_KEY, value);
      done();
    });
    const erase = () => next(async () => { await mini.kv.delete(INSIGHTS_KEY); });
    const soon = debounce(() => { if (keeps()) void save(); }, 2000, 10_000);
    return {
      record, clock, save, show, keeps,
      get trouble() { return trouble; },
      load: () => (keeps() ? next(readIn) : Promise.resolve()),
      add: (r: Run) => { if (!record.add(r, Date.now())) return; if (keeps()) soon(); show(); },
      drop: (command: string | null) => {
        const out = record.drop(command, Date.now());
        if (keeps()) void (command === null ? erase() : save());
        show();
        return out;
      },
      putBack: (runs: readonly Run[]) => { record.putBack(runs, Date.now()); if (keeps()) void save(); show(); },
      refresh: () => {
        const is = keeps();
        if (is === was) { show(); return; }
        was = is;
        if (is) void save();
        else { record.onlyHere(); void erase(); setGone(null); }
        show();
      },
      /** Turned off while Terminal was closed, or in a version that did not know this key: nothing stays behind. */
      sweep: () => { if (!keeps()) void next(async () => { if ((await mini.kv.get<unknown>(INSIGHTS_KEY)) !== undefined && !keeps()) await mini.kv.delete(INSIGHTS_KEY); }).then(() => { trouble = false; }); },
      start: () => { alive = true; },
      stop: () => { alive = false; },
    };
  }, []);

  useEffect(() => { self.start(); self.sweep(); return self.stop; }, [self]);

  const close = (then?: () => void) => { setOpened(null); setGone(null); requestAnimationFrame(() => { now.current.focus(); then?.(); }); };
  const open = () => {
    setOpened({ target: deps.target() });
    setGone(null);
    if (self.keeps()) { setState("loading"); void self.load().then(() => setState("ready")); } else setState("ready");
    if (!View) void import("./InsightsDialog").then((m) => { setView({ it: m.InsightsDialog }); }, () => { setOpened(null); mini.ui.toastError("Command insights could not open. Try again."); });
  };
  const setting = (patch: Partial<TermSettings>) => void Promise.resolve(mini.updateSettings({ ...patch })).catch(() => mini.ui.toastError("Mini could not save this setting. Try again."));

  const ui = opened && View ? (
    <View.it app={{
      runs: self.record.runs, state, keeps: self.keeps(), hears: deps.settings().shellIntegration, trouble: self.trouble, gone, snippets: deps.snippets, target: opened.target, no,
      notNow: (command) => setNo(new Set([...no, command])),
      put: (command) => { const { target } = opened; close(() => { if (!target?.put(command)) mini.ui.toast("That terminal is not in front any more, so nothing was put there"); }); },
      copy: deps.copy,
      saveSnippet: (command) => close(() => now.current.saveSnippet(command)),
      drop: (command) => { const runs = self.drop(command); setGone(runs.length ? { runs, command } : null); },
      undo: () => { if (gone) self.putBack(gone.runs); setGone(null); },
      remember: () => setting({ persistHistory: true }), hear: () => setting({ shellIntegration: true }),
      close: () => close(),
    }} />
  ) : null;

  return {
    open, ui, refresh: self.refresh,
    began: (id, since) => self.clock.began(id, since),
    ended: (id, ms) => self.clock.ended(id, ms, Date.now()),
    passed: (id) => { self.clock.take(id, Date.now()); },
    finished: (id, e) => {
      const at = Date.now(), ms = self.clock.take(id, at);
      if (typeof e.command === "string") self.add({ command: e.command, folder: typeof e.cwd === "string" ? tidyPath(e.cwd) : "", at: at - (ms ?? 0), ms, exit: typeof e.exitCode === "number" ? e.exitCode : null });
    },
    forget: (command) => { self.drop(command); },
  };
}
