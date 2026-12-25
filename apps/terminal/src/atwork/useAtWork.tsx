// Labs: Sessions by what they are doing (`labsAtWork`). The app's part: App.tsx calls `useAtWork` once, tells it what happened, and
// uses the names it gives. The rules are in model.ts, what is known of each session in works.ts, what is drawn in parts.tsx and
// Overview.tsx; all of it is loaded only while the lab is on. Off, the sessions pass through untouched and nothing is kept.
import { type PtySession, mini } from "@mini/sdk";
import { IconButton } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { debounce, type LiveSession } from "../live";
import { shortcutFor, shortcutLabel } from "../keys";
import { inTabOrder, type SessionView } from "../sessions";
import type { OsKind, TermSettings } from "../settings";
import { WORK_KEY } from "./key";
import type { Hit, Hits } from "./find";
import type { OverviewDeps } from "./Overview";
import type { HeadDeps, HeadPane, Heads, ListProps } from "./parts";
import type { Works } from "./works";

const load = () => Promise.all([import("./works"), import("./parts"), import("./picture"), import("../secretCover"), import("./model"), import("./acts"), import("./find")]).then(([w, p, pic, cover, model, acts, find]) => ({ ...w, ...p, ...pic, ...acts, findInText: find.findInText, maskedText: cover.maskedText, stateWord: model.stateWord }));
type Code = Awaited<ReturnType<typeof load>>;
const KEEP_MS = 1500;
/** Pictures asked of the host at once, for sessions whose terminal is not here. */
const ASKS = 4;

/** What it needs of the app. `live` is asked while drawing, the others only when something happens. */
export interface AtWorkDeps {
  settings(): TermSettings;
  live(id: string): LiveSession | undefined;
  /** Read the host's list again. */
  again(): void;
  select(id: string): void;
  start(): void;
  /** The keyboard goes back to the terminal in front. */
  focus(): void;
  os: OsKind;
  /** Chat is showing in the pane: show its terminal. */
  showTerminal(id: string): void;
  /** Run the last command of a session again; says why when it does not. */
  runAgain(id: string): Promise<void>;
  /** Closes these, one after another. How many of the tabs that went can come back. */
  close(ids: readonly string[]): Promise<number>;
  /** The tabs closed last come back. */
  reopen(n: number): void;
  restart(id: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  /** The person took the shells back: a banner in the app says so. */
  taken(): boolean;
}

/** The sessions as the tabs have them, with the number a tab carries when others have its name too. */
export type Order = ReadonlyMap<string, { name: string; dup: number }>;

export interface AtWork {
  on: boolean;
  /** The sessions, named by what they are doing; as they came while the lab is off. */
  sessions: SessionView[] | null;
  /** The same for a list that has only just come. */
  name(views: SessionView[]): SessionView[];
  /** What a session is called this moment, or null with the lab off. */
  titleOf(id: string): string | null;
  listed(raw: readonly PtySession[]): void;
  finished(id: string, e: { command?: unknown; exitCode?: unknown; cwd?: unknown }): void;
  changed(id: string): void;
  printed(id: string): void;
  /** Settings may have changed. */
  refresh(): void;
  /** Terminal came on screen, or went. */
  seen(on: boolean): void;
  mark(v: SessionView | undefined): JSX.Element | null;
  /** How it stands, in a word, when its name does not say. */
  word(v: SessionView | undefined): string;
  /** `stop`: the row Tab goes to, and the one the arrows went to last. */
  list(order: Order, activeId: string | null, stop: ListProps["stop"]): JSX.Element | null;
  /** All sessions at once: open or closed, and the button for it. */
  toggle(): void;
  button(shortcut: string): JSX.Element | null;
  overview(order: Order, activeId: string | null): JSX.Element | null;
  open: boolean;
  /** Headers on these panes. True when a pane has other rows now. */
  heads(panes: readonly HeadPane[], d: Omit<HeadDeps, "looking">): boolean;
}

export function useAtWork(views: SessionView[] | null, deps: AtWorkDeps): AtWork {
  const now = useRef(deps);
  now.current = deps;
  const [on, setOn] = useState(() => mini.settings?.labsAtWork === true);
  const [code, setCode] = useState<Code | null>(null);
  const [version, again] = useState(0);
  const [open, setOpen] = useState(false);
  const [looking, setLooking] = useState(true);
  const works = useRef<Works | null>(null), heads = useRef<Heads | null>(null), raw = useRef<readonly PtySession[] | null>(null);
  /** The headers went with the lab, and the panes have their row back. */
  const bare = useRef(false);
  const keep = useRef(debounce(() => { const w = works.current; if (w) void mini.kv.set(WORK_KEY, w.toKeep()).catch(() => { /* not remembered */ }); }, KEEP_MS, 8000)).current;

  useEffect(() => {
    if (!on) return;
    let dead = false;
    void Promise.all([load(), mini.kv.get<unknown>(WORK_KEY).catch(() => undefined)]).then(([c, kept]) => {
      if (dead) return;
      const w = new c.Works({
        log: (id) => now.current.live(id)?.log ?? null, cwd: (id) => now.current.live(id)?.cwd ?? "", snapshot: async (id) => (await mini.pty.snapshot(id, SNAP)).text,
        changed: () => again((n) => n + 1), keep,
      }, kept);
      works.current = w;
      heads.current = new c.Heads();
      if (raw.current) w.listed(raw.current); else now.current.again();
      setCode(c);
    }, () => mini.ui.toastError("Could not load the names of the sessions. Reopen Terminal to try again."));
    return () => {
      dead = true;
      keep.flush();
      works.current?.dispose(); works.current = null;
      bare.current = heads.current?.clear() ?? false; heads.current = null;
      raw.current = null;
      setCode(null); setOpen(false);
    };
  }, [on, keep]);

  const sessions = useMemo(() => (views && code && works.current ? works.current.name(views) : views), [views, code, version]);
  const at = useRef(sessions);
  at.current = sessions;

  const close = useCallback(() => { setOpen(false); requestAnimationFrame(() => now.current.focus()); }, []);
  const texts = useRef(new Map<string, { stamp: number; text: string }>()).current;
  useEffect(() => { if (!open) texts.clear(); }, [open]);
  const shots = useMemo((): OverviewDeps | null => {
    if (!code) return null;
    // Nothing can be done with a shell that is not Terminal's any more, and why stands behind this.
    const seeBanner = () => { if (now.current.taken()) setOpen(false); };
    let busy = 0;
    const line: (() => void)[] = [];
    const turn = async <T,>(ask: () => Promise<T>): Promise<T> => { if (busy >= ASKS) await new Promise<void>((ok) => line.push(ok)); busy++; try { return await ask(); } finally { busy--; line.shift()?.(); } };
    /** What the host sent of a session, while all of them are looked through: typing on asks for nothing again. */
    const whole = async (id: string, going: { stopped: boolean }): Promise<string> => {
      const stamp = works.current?.stamp(id) ?? 0, had = texts.get(id);
      if (had?.stamp === stamp) return had.text;
      const text = await turn(async () => (going.stopped ? null : (await mini.pty.snapshot(id)).text));
      if (text !== null) texts.set(id, { stamp, text });
      return text ?? "";
    };
    const covered = (lines: string[], id: string) => { const l = now.current.live(id); return (l ? l.covering : now.current.settings().labsCoverSecrets) ? code.maskedText(lines.join("\n")).split("\n") : lines; };
    return {
      picture: (id) => {
        const l = now.current.live(id);
        if (l) {
          const x = code.pictureOf(l.term, l.term.options.theme ?? {}), lines = covered(x.lines, id);
          // A covered line is not the one its colours were read from.
          return { ...x, lines, inks: lines.map((t, i) => (t === x.lines[i] ? x.inks?.[i] ?? [] : [])) };
        }
        return turn(() => mini.pty.snapshot(id, SNAP / 4)).then((r) => { const x = code.pictureFrom(r.text); return { ...x, lines: covered(x.lines, id) }; });
      },
      ending: (id, n) => {
        const here = works.current?.lines(id, 60);
        if (here) return covered(code.lastWords(here, n), id);
        // The host's text ends with the prompt that came after.
        return now.current.live(id) ? null : turn(() => mini.pty.snapshot(id, SNAP / 4)).then((r) => covered(code.lastWords(r.text.split("\n").slice(0, -1), n), id));
      },
      watch: (id, printed) => { const s = now.current.live(id)?.term.onWriteParsed(printed); return s ? () => s.dispose() : null; },
      stamp: (id) => works.current?.stamp(id) ?? 0,
      find: (id, words, going) => {
        const l = now.current.live(id), cover = (l ? l.covering : now.current.settings().labsCoverSecrets) ? code.maskedText : null;
        return l ? code.findHere(l, words, cover, going) : whole(id, going).then((text) => code.findInText(text, words, cover, going));
      },
      key: (e) => { const sc = shortcutFor(e, now.current.os, false); return sc === "closePane" ? "close" : sc === "runAgain" ? "again" : sc === "find" ? "find" : null; },
      keys: { close: shortcutLabel("closePane", now.current.os), again: shortcutLabel("runAgain", now.current.os), find: shortcutLabel("find", now.current.os) },
      againOf: (v) => code.againOf(v, now.current.live(v.id)),
      again: async (id, plan) => {
        if (now.current.taken()) { seeBanner(); await now.current.runAgain(id); return; }
        // Its terminal has to be there to know what ran and to type in it.
        if (!now.current.live(id)) { now.current.select(id); setOpen(false); }
        const why = await code.stopFirst(() => now.current.live(id), plan);
        if (why) mini.ui.toast(why); else await now.current.runAgain(id);
      },
      restart: (id) => { seeBanner(); return now.current.restart(id); },
      rename: (id, name) => { seeBanner(); return now.current.rename(id, name); },
      close: async (ids) => {
        seeBanner();
        const back = await now.current.close(ids);
        undo.current = back;
        if (back) mini.ui.toast(ids.length === 1 ? "Session closed" : `${ids.length} sessions closed`, BACK);
      },
    };
  }, [code]);
  /** How many tabs the button of the last toast brings back. */
  const undo = useRef(0);
  useEffect(() => (on ? mini.on("command", (c: { name?: string; args?: unknown }) => {
    if (c.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== BACK || !undo.current) return;
    now.current.reopen(undo.current); undo.current = 0;
  }) : undefined), [on]);

  /** Go to a line of what a session printed. */
  const goLine = (id: string, hit: Hit, hits: Hits) => {
    if (!code) return;
    const row = code.rowNow(hit, hits);
    now.current.select(id); now.current.showTerminal(id); close();
    void code.goToLine(() => now.current.live(id), hit, row).then((why) => { if (why) mini.ui.toast(why); });
  };

  const [Overview, setOverview] = useState<typeof import("./Overview").Overview | null>(null);
  const toggle = () => {
    if (!code) return;
    if (open) { close(); return; }
    // Say what is true now, for the sessions nobody has opened yet.
    now.current.again();
    void import("./Overview").then((m) => { setOverview(() => m.Overview); setOpen(true); }, () => mini.ui.toastError("Could not show all sessions. Try again."));
  };

  return {
    on: !!code, open, sessions, toggle,
    name: (v) => works.current?.name(v, true) ?? v,
    titleOf: (id) => works.current?.titleNow(id) ?? null,
    listed: (list) => { if (!on) return; raw.current = list; works.current?.listed(list); },
    finished: (id, e) => works.current?.finished(id, e),
    changed: (id) => works.current?.logChanged(id),
    printed: (id) => works.current?.printed(id),
    refresh: () => {
      const next = mini.settings?.labsAtWork === true;
      if (on && !next) { keep.cancel(); works.current?.dispose(); works.current = null; void mini.kv.delete(WORK_KEY).catch(() => {}); if (open) close(); }
      setOn(next);
    },
    seen: setLooking,
    mark: (v) => (code && v?.work ? <code.Mark work={v.work} /> : null),
    word: (v) => (code && v?.work ? code.stateWord(v.work, v.title) : ""),
    list: (order, activeId, stop) => (code && sessions ? <code.SessionList views={inTabOrder(sessions, [...order.keys()])} nth={(v) => { const at = order.get(v.id); return at?.name === v.title ? at.dup : 0; }} activeId={activeId} stop={stop} looking={looking} onSelect={(id) => now.current.select(id)} /> : null),
    button: (key) => (code && (sessions?.length ?? 0) > 1 ? <IconButton icon="grid" label={`Show all sessions (${key})`} haspopup="dialog" expanded={open} onClick={toggle} /> : null),
    overview: (order, activeId) => (open && code && shots && Overview && sessions
      ? <Overview views={inTabOrder(sessions, [...order.keys()])} nth={(v) => { const at = order.get(v.id); return at?.name === v.title ? at.dup : 0; }} activeId={activeId} looking={looking} deps={shots} onClose={close} onPick={(id) => { now.current.select(id); close(); }} onLine={goLine} onNew={() => { now.current.start(); setOpen(false); }} /> : null),
    heads: (panes, d) => { if (code && heads.current) return heads.current.draw(panes, { ...d, looking }); const was = bare.current; bare.current = false; return was; },
  };
}
const SNAP = 48 * 1024;
/** The button on "Session closed". Its own words: the team's toasts answer to "Undo". */
const BACK = "Bring it back";
