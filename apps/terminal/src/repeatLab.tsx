// Labs: Run again when you save. App.tsx calls `useRepeat` once, tells it what happens in the sessions, and places what it returns:
// the row in the menus, the pill with Stop, the mark on the tab. When it runs is repeat.ts, what may run repeatRules.ts, and how a
// save is heard repeatSaves.ts. Off, nothing is offered, heard or followed; on, nothing is until the person presses the row.
import { mini } from "@mini/sdk";
import { Button, Icon, MenuItem, Pill } from "@mini/kit";
import type { IconName } from "@mini/kit/src/icons";
import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { shortCommand } from "./cmdLog";
import type { cmdPill } from "./cmdStatus";
import { byPerson, type LastActions } from "./lastActions";
import type { LiveSession } from "./live";
import { type Outcome, type Repeat, Repeats } from "./repeat";
import { isAutomatic, whyNot } from "./repeatRules";
import { editorSaves, folderSaves, placeIn } from "./repeatSaves";
import { rerunPlan } from "./rerun";
import { maskedText } from "./secretCover";
import type { SessionView } from "./sessions";
import type { OsKind, TermSettings } from "./settings";
import { atPrompt } from "./setupsLab";
import "./repeat.css";

const ACTION = "terminal.last.repeat.v1";

export interface RepeatDeps {
  settings(): TermSettings;
  os: OsKind;
  activeId: string | null;
  sessions: readonly SessionView[];
  live(id: string): LiveSession | undefined;
  last: LastActions;
  /** Terminal is on screen, and the person has not taken its shells back. */
  looking(): boolean;
  taken(): boolean;
}

export interface RepeatOffer { name: string; icon: IconName; sub: string; run(): void }
export interface RepeatLab {
  refresh(): void;
  began(id: string): void;
  ended(id: string, exit: number | null): void;
  input(data: string, id: string): void;
  moved(id: string, cwd: string): void;
  stopAll(): void;
  /** What More, "Find any action" and the right-click menu offer for the session in front, or null where it is not offered. */
  offer(): RepeatOffer | null;
  /** That, as a row of the right-click menu. */
  row(close: () => void): JSX.Element | null;
  /** In place of the bar's status pill while the session in front repeats. */
  pill(now: ReturnType<typeof cmdPill> | null, show: () => void): JSX.Element | null;
  repeats(ids: readonly string[]): boolean;
}

/** On a tab whose session repeats a command. */
export const RepeatMark = () => <span class="trepeat" role="img" aria-label="Repeats on save" title="Repeats on save"><Icon name="sync" size={11} /></span>;

async function outcomeOf(s: LiveSession | undefined, exit: number | null): Promise<Outcome> {
  if (exit === 0) return { words: "Passed", kind: "ok" };
  if (exit === null || exit === 130 || exit === 143) return { words: "Stopped", kind: "neutral" };
  const { countWords, findProblems, worthReading } = await import("./problems");
  // The terminal has taken in what came with the mark by then.
  await new Promise((r) => setTimeout(r, 0));
  const e = s?.last.entry, lines = e && !e.running && worthReading(e.command, exit) ? s.last.lines(e)?.lines : null;
  const found = lines && e ? findProblems(lines, { command: e.command, cwd: e.cwd }) : null;
  return { words: found?.errors ? countWords({ ...found, warnings: 0 }) : "Failed", kind: "danger" };
}

export function useRepeat(d: RepeatDeps): RepeatLab {
  const [on, setOn] = useState(() => d.settings().labsRepeat);
  const [, draw] = useState(0);
  const now = useRef(d);
  now.current = d;
  /** Ends what is followed for a session, and the word from the Editor. */
  const followed = useRef(new Map<string, () => void>()).current;
  const editor = useRef<(() => void) | null>(null);
  /** The newest command a coding agent was seen in, per session, by its number. */
  const agentIn = useRef(new Map<string, number>()).current;
  const desk = useRef<Repeats | null>(null);
  desk.current ??= new Repeats({
    ready: (id) => { const s = now.current.live(id); return !!s && atPrompt(s); },
    run: (id, command, cwd) => now.current.last.repeat(id, command, cwd, now.current.taken()),
    outcome: (id, exit) => outcomeOf(now.current.live(id), exit),
    say: (text) => mini.ui.toast(text),
    changed: () => {
      const r = desk.current;
      for (const [id, off] of followed) if (!r?.get(id)) { followed.delete(id); off(); }
      if (r?.size) editor.current ??= editorSaves(() => desk.current?.saved());
      else { editor.current?.(); editor.current = null; }
      draw((n) => n + 1);
    },
  });
  const all = desk.current;

  useEffect(() => () => { all.close(); editor.current?.(); editor.current = null; for (const off of followed.values()) off(); followed.clear(); }, [all, followed]);
  // Another workspace is another set of files.
  useEffect(() => {
    let was = mini.context?.workspace;
    return mini.on("context", () => { const next = mini.context?.workspace; if (next !== was) { was = next; all.stopAll("because you went to another workspace"); } });
  }, [all]);
  // A session that ended or went takes its repeat along; one with an agent in it is remembered for that command.
  useEffect(() => {
    for (const v of d.sessions) { const n = v.agent && !v.ended ? d.live(v.id)?.last?.entry?.n : undefined; if (n !== undefined) agentIn.set(v.id, n); }
    for (const id of all.ids()) { const v = d.sessions.find((x) => x.id === id); if (!v || v.ended) all.stop(id); }
  }, [d.sessions, all, agentIn]);

  const refresh = useCallback(() => {
    const next = now.current.settings().labsRepeat;
    setOn(next);
    if (!next) desk.current?.stopAll();
  }, []);

  /** Why the last command of this session can't repeat, or null. */
  const refusal = (id: string): string | null => {
    const { live, sessions, os } = now.current, s = live(id), v = sessions.find((x) => x.id === id), e = s?.last?.entry ?? null;
    if (!s || s.ended) return "No terminal session is open";
    return whyNot(e, { cwd: s.cwd || (v?.cwd ?? ""), screen: s.last.usedScreen, agent: !!v?.agent || (!!e && agentIn.get(id) === e.n), os });
  };

  /** The person's press. Null when it repeats now, else why not. */
  const start = async (id: string): Promise<string | null> => {
    const s = now.current.live(id), e = s?.last.entry, why = refusal(id);
    if (why || !s || !e?.command) return why ?? "No terminal session is open";
    if (now.current.taken()) return "The Terminal can no longer run commands here";
    const plan = rerunPlan(e, s.rerunNow(false), s.cwd);
    if (plan.do !== "run") return plan.do === "no" ? plan.say : "This command can't repeat";
    const place = await placeIn(e.cwd);
    if (place === null) return "This folder is not in your workspace folder, so Terminal can't see when its files are saved";
    // The look at the folder took a moment, and the person may have gone on.
    if (now.current.live(id) !== s || s.last.entry !== e || refusal(id) || !now.current.settings().labsRepeat) return "Something else ran in this terminal. Try again";
    all.start(id, e.command, e.cwd);
    followed.get(id)?.();
    followed.set(id, folderSaves(place, () => all.touched(id)));
    mini.ui.toast("It runs again when you save, until you press Stop");
    return null;
  };
  const press = (id: string) => {
    if (all.get(id)) all.stop(id); else void start(id).then((why) => { if (why) mini.ui.toast(why); });
    now.current.live(id)?.focus();
  };

  const latest = useRef(start);
  latest.current = start;
  // From Mini's bar: the person's own press only, with Terminal in sight.
  useEffect(() => mini.handle(ACTION, async (_input: unknown, ctx) => {
    const { activeId: id, looking, settings } = now.current;
    if (!byPerson(ctx)) throw new Error("Only the person using Mini can do this");
    if (!settings().labsRepeat) throw new Error("Turn on “Run again when you save” in Settings › Labs first");
    if (!looking() || !id) throw new Error("Open Terminal first, so you can see the command");
    if (all.get(id)) { all.stop(id); return { repeats: false }; }
    const why = await latest.current(id);
    if (why) throw new Error(why);
    return { repeats: true };
  }), [all]);

  const words = (r: Repeat, s: LiveSession | undefined) => (s?.covering ? maskedText(r.command) : r.command);
  const offer = (): RepeatOffer | null => {
    const id = d.activeId;
    if (!on || !id) return null;
    const r = all.get(id), s = d.live(id), run = () => press(id);
    if (r) return { name: "Stop running this when files are saved", icon: "stop", sub: `${words(r, s)} repeats now`, run };
    const e = s?.last?.entry;
    if (!e || refusal(id)) return null;
    const command = shortCommand(e);
    return { name: "Run this again when files are saved", icon: "sync", sub: `${s?.covering ? maskedText(command) : command}, until you stop it`, run };
  };
  return {
    refresh,
    began: (id) => all.began(id),
    ended: (id, exit) => all.ended(id, exit),
    input: (data, id) => { if (all.get(id) && !isAutomatic(data)) all.typed(id); },
    moved: (id, cwd) => all.moved(id, cwd),
    stopAll: () => all.stopAll(),
    repeats: (ids) => ids.some((id) => !!all.get(id)),
    offer,
    row: (close) => { const o = offer(); return o && <MenuItem icon={o.icon} sub={o.sub} onClick={() => { close(); o.run(); }}>{o.name}</MenuItem>; },
    pill: (run, show) => {
      const id = d.activeId, r = all.get(id);
      if (!id || !r) return null;
      const command = words(r, d.live(id)), said = r.running ? run?.text ?? "Running" : r.outcome?.words;
      const tip = `${command} runs again when you save in the Editor or a file changes in its folder${said ? `. Latest: ${said}` : ""}`;
      return (
        <span class="repeatpill">
          <button type="button" class="cmdpill" title={`${tip}. Show where it started.`} aria-label={`${tip}. Show where it started`} onClick={show}>
            <Pill kind={r.running ? "progress" : r.outcome?.kind ?? "neutral"} icon="sync"><span>{said ? <><span class="repeat-words">Repeats on save · </span>{said}</> : "Repeats on save"}</span></Pill>
          </button>
          <Button size="sm" kind="ghost" label={`Stop running ${command} when files are saved`} onClick={() => press(id)}>Stop</Button>
        </span>
      );
    },
  };
}
