import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useKeepFocus } from "./keepFocus";
import { Button, Chip, ChipGroup, Icon, IconButton, Pill, TextArea, ago, useListMotion, useUnfold, shortcutTitle } from "@mini/kit";
import { NextIdeas } from "./NextIdeas";
import { EACH_HEAD, onOneLine, pinLabel, splitPointed, tweaksFor, type Pointed } from "../core/point";
import { capabilityInfo } from "@mini/types";
import { askWords, isReachAsk } from "../core/app/reach";
import { FOLLOW_UPS, freshFollowUps } from "../core/examples";
import type { Idea } from "../core/ideas";
import type { Asked } from "../core/askabout";
import { andList } from "../core/touch";
import { numberAt } from "../core/app/history";
import { planForPeople } from "../core/app/planread";
import { putBackAsk } from "../core/app/keepPrompt";
import { problemWords } from "../core/app/problemWords";
import type { CutWords } from "../core/app/unfinished";
import { holdLine, type LineHold, type LinedUp, MAX_LINED_UP } from "../core/lineUp";
import type { CapDraft, Said, Turn } from "../core/types";
import { type BuildStep, plainFailure } from "./BuildProgress";
import { FirstQuestions, type FirstQuestionsProps } from "./FirstQuestions";
import { pressLine, pressRows, type StepsRead } from "../core/planSteps";
import { useActedSettle } from "./motion";
import { useEnterSend } from "./useEnterSend";
import { ApartFirst, type ApartView } from "./ApartFirst";
import { SaidOf, SayFirst } from "./SayFirst";
import { useNewestLine } from "./useNewestLine";
import { QUIET_LINE } from "../core/app/noAnswer";
import { useReplace } from "./useReplace";

/** The running turn's line: the step in progress while a planned reply is written (Labs), else the engine's own line. */
function runLine(run: ThreadRun): string | undefined {
  if (run.step !== "writing" || !run.steps?.plan) return run.progress;
  return pressLine(pressRows(run.steps, run.step)) ?? run.progress;
}

/** The turn the engine is working on: what was asked and the one progress line shown for it. */
export interface ThreadRun {
  ask: string;
  /** What is done so far, a line for each thing (core/app/doneWords.ts). */
  done?: readonly string[];
  /** The latest progress line from `runTurn`'s `emit`. Each one replaces the last. */
  progress?: string;
  /** Capabilities an edit would add, while the engine waits for Allow or Not now (§1.7). */
  approval?: readonly string[];
  /** What the app would read from other apps (core/app/crossApp.ts `usesLine`), while the engine waits for Allow or Not now. */
  uses?: string;
  /** Some of it is from a website (core/app/webData.ts): Mini asks about that itself when the app first reads it. */
  usesWeb?: boolean;
  /** The same requests in full (hosts, folders, the app's reason), when the engine gave them: the words name the exact site. */
  asks?: readonly CapDraft[];
  /** Other people use the app: what this change means for them, told before it is made (core/app/sayFirst.ts). */
  said?: Said;
  /** Some of what they put in would go, so the change waits for a yes. */
  saidAsks?: boolean;
  /** The step the progress line belongs to (BuildProgress.tsx), for the stage's checklist. */
  step?: BuildStep;
  /** Plan first: the plan this turn is being made from, once it is known. Shown behind "See the plan". */
  plan?: string;
  /**
   * Steps made for each build (Labs, `labsPlanSteps`): what the writing reply says so far of its own steps
   * (core/planSteps.ts). While it writes with a plan, the turn's line says the step ("Step 2 of 4: Add a total row").
   */
  steps?: StepsRead;
  /** The AI model has given no word for a while (core/app/noAnswer.ts). */
  quiet?: boolean;
}

/** A question first: what Builder asks before it makes an app that was hardly described. What is sent next answers it too. */
export interface ThreadQuestion extends FirstQuestionsProps {
  /** What the person asked for. */
  ask: string;
}

/** Show where it changed (Labs): the line for the change that left version `sha`. */
export interface ThreadWhere {
  sha: string;
  /** "2 new parts and 1 changed in your app." */
  words: string;
  onShow: () => void;
}

export interface ThreadProps {
  turns: readonly Turn[];
  /** Index in `turns` of the turn the app is at (`AppDraft.head`); -1 with no turns. */
  head: number;
  /** The turn in flight, or undefined when nothing runs. */
  running?: ThreadRun;
  /** The first thing still wrong after the last turn, when it failed. */
  problem?: string;
  onSend: (ask: string) => void;
  onStop: () => void;
  onUndo?: () => void;
  onShowChanges?: (turn: Turn) => void;
  /** The id of the turn people have, when the app is published (core/published.ts `liveVersion`). */
  published?: string;
  /** Whether turn `i`'s version can be gone back to, or brought back when it is undone (`canGoTo` and `canGoForwardTo` in core/app/history.ts). */
  canGoTo?: (i: number) => boolean;
  /** Go back to turn `i`'s version; the later turns stay, undone. */
  onGoTo?: (i: number) => void;
  onFix?: () => void;
  /** Asks for what does not work yet in the version on screen (`Turn.left`). */
  onFixLeft?: (ask: string) => void;
  onAllow?: () => void;
  onNotNow?: () => void;
  /** In a copy of an app that others have too: the change that waits, with what to know first (useOwnCopy.ts). */
  waiting?: ApartView;
  /** Said while a change is made: whose app it changes, where it still is the same as the others'. */
  only?: string;
  /** Who gets a change that is said first, and when; the usual words when absent. */
  saidFoot?: string;
  /** One thing to do with the newest version, now that it is there. */
  offer?: { text: string; label: string; onPress: () => void };
  /** The ask that keeps what people would no longer see, when the version on screen shows less of it than theirs. */
  keepTheirs?: string;
  /** Asks offered under a finished turn while the lab below is off; a press only fills the box. Defaults to FOLLOW_UPS; an empty list shows none. */
  suggestions?: readonly string[];
  /** Ideas for this app (Labs): what to improve next, each with why it fits. Given: shown in place of `suggestions`, and one press makes it. */
  ideas?: readonly Idea[];
  /** Turns an idea down for this app, or takes that back. */
  onPass?: (key: string, down: boolean) => void;
  /** Makes an idea without the model. False: it is one to ask for. */
  onMakeIdea?: (idea: Idea) => boolean;
  /** Point at your app (Labs): what is pinned on the stage, in order. Absent: the lab is off. */
  pins?: readonly Pointed[];
  /** Takes one pin off (by its path). */
  onUnpin?: (path: string) => void;
  /** Goes back to a part that waits in the list, to change what is said about it. */
  onPin?: (path: string) => void;
  /** Try another way (Labs): copy the app from the version on show into a new project. Absent: the lab is off. */
  onAnother?: () => void;
  /** App notes (Labs): the quiet line above the box, and a note offered from the last ask. Absent: the lab is off. */
  notes?: ThreadNotes;
  /** The rules that the team has for all its apps (core/teamRules.ts), in a line. Absent: there are none. */
  rules?: { line: string; on: boolean; onOpen: () => void };
  /** Which style the app is in, and a way to another (Styles.tsx). */
  style?: ComponentChildren;
  /**
   * Words to put in the box, for the person to read, edit and send (Feedback comes home's Change this). A new `key` fills it
   * again; nothing is sent until they send it.
   */
  fill?: { ask: string; key: number };
  /** The box has taken the words of this key. */
  onFilled?: (key: number) => void;
  /** Where words typed and not sent are kept while the chat is not on screen. Absent: they go with it. `kept`: those from before Mini closed. */
  words?: { get: () => string; set: (text: string) => void; kept?: string };
  /** What the app was made from, with the way back (ui/origins.tsx): the first line of the chat. Absent: it was made from words alone. */
  origin?: ComponentChildren;
  /** Shown above the chat (Versions in pictures, Labs). */
  top?: ComponentChildren;
  /** Ask without changing (Labs): questions about the app answered in the chat, with no change to it. Absent: the lab is off. */
  ask?: ThreadAsk;
  /** What was done at once and needed no change, when questions are off (`Asked.told`). */
  atOnce?: ThreadAsk["asked"];
  /**
   * Show where it changed (Labs): a quiet line under the current change saying how many places changed, with Show me to walk
   * through them again. Given only for the change whose version is `sha`. Absent: the lab is off or there is nothing to say.
   */
  where?: ThreadWhere;
  /** Line up changes (Labs): changes typed while one runs wait under it and start in turn. Absent: the lab is off. */
  lineUp?: ThreadLineUp;
  /** What Builder asked in place of making the app. Shown as the newest thing in the chat until it is answered. */
  question?: ThreadQuestion;
  /** The last ask came to nothing. It stays in the chat, with why and a way on, until something else is sent. */
  unsent?: ThreadUnsent;
  /** The last ask was cut off with something of it there: what happened, what is kept, and one press to go on. */
  cutOff?: ThreadCut;
  /** The AI model stopped answering during the last checks of the version on screen. */
  cutShort?: boolean;
  /** The person stopped a change to the app: one line says that the app is as it was, until something else is sent. */
  stopped?: boolean;
  /**
   * App first (docs/design/builder-no-code.md): the chat is only its box, under the app. It opens upwards while the person writes
   * and while there is something to read or answer; every version is in the chat itself. Absent: the chat as a column.
   */
  docked?: boolean;
  /** A narrow window shows the app and not the chat's lines: what a new version did is said in one line over the box. */
  /** What a change did is said beside the app just now (Test and fix), so the box does not open over it to say so too. */
  told?: boolean;
  apart?: boolean;
}

/** An ask that changed nothing: what was asked, and why in plain words. */
export interface ThreadUnsent {
  ask: string;
  message: string;
  /** Send it again. Absent when the stage already offers that (no app was made at all). */
  onRetry?: () => void;
}

/** An ask that was cut off with part of the work kept (core/app/unfinished.ts). */
export interface ThreadCut {
  ask: string;
  /** Absent: Mini was closed. */
  why?: "stopped" | "failed";
  /** Absent when there is no app yet: the stage says it then, with the way on. */
  words?: CutWords;
  onGoOn?: () => void;
  onDiscard?: () => void;
}

/** Line up changes (Labs) as the chat shows it (core/lineUp.ts). */
export interface ThreadLineUp {
  waiting: readonly LinedUp[];
  /** Why the line is held; absent while it moves on its own. */
  hold?: LineHold;
  /** True for the turn that started from the line, so it rises into place from where it waited. */
  lifted?: boolean;
  onLineUp: (said: string) => void;
  onRemove: (id: string) => void;
  onFront: (id: string) => void;
  onTogether: () => void;
  onGoOn: () => void;
  onClear: () => void;
}

/** Ask without changing (Labs) as the chat shows it. */
export interface ThreadAsk {
  /** Questions answered so far, each after the number of turns there were when it was asked. */
  asked: readonly (Asked & { after: number })[];
  /** The question being answered now, and the answer so far. */
  answering?: { q: string; soFar: string };
  /** Why the last question got no answer. */
  problem?: string;
  onAsk: (question: string) => void;
  onStop: () => void;
}

/** App notes (Labs) as the chat shows them. */
export interface ThreadNotes {
  /** "Keeping in mind: …" or the invitation to add some (core/appnotes.ts `notesLine`). */
  line: string;
  count: number;
  onOpen: () => void;
  /** A note read from the last ask, offered once. */
  offer?: { note: string; onKeep: () => void; onSkip: () => void };
}

/** "About the button “Add habit”": what an ask pointed at, under the person's words. Names only, never paths or markup. */
function PointedLine({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return <p class="bd-turn-about"><Icon name="cursor" size={12} />About {names.join(", ")}</p>;
}

/**
 * Plan first: what Builder planned for a turn, in everyday words, closed until the person opens it. It is there to read, not
 * to approve: the app is made straight away, and the next message changes anything that is off. Nothing shows without a plan.
 */
function PlanView({ plan }: { plan?: string }) {
  const parts = planForPeople(plan);
  if (parts.length === 0) return null;
  return (
    <details class="bd-turn-plan">
      <summary><Icon name="right" size={12} />See the plan</summary>
      <div class="bd-turn-plan-body">
        {parts.map((part) => (
          <section key={part.label}>
            <p class="bd-turn-plan-h">{part.label}</p>
            {part.lines.length === 1 ? <p>{part.lines[0]}</p> : <ul>{part.lines.map((line) => <li key={line}>{line}</li>)}</ul>}
          </section>
        ))}
      </div>
    </details>
  );
}

/** The tweaks that fit every pin: one kind's own when they share a kind, the common ones otherwise. */
function tweaksForPins(pins: readonly Pointed[]) {
  const kinds = new Set(pins.map((p) => p.kind));
  return tweaksFor(kinds.size === 1 ? (pins[0]?.kind ?? "") : "");
}

/** "Keep its own data on this Mac and show progress and messages in Mini": the plain words for what a change adds. */
export function capsSentence(ids: readonly string[], asks: readonly CapDraft[] = []): string {
  // The internet (each website by name) and the AI model have their own words (core/app/reach.ts); the rest are the install review's.
  const parts = [
    ...ids.filter((id) => !isReachAsk(id) || asks.some((a) => a.id === id)).map((id) => {
      const ask = asks.find((a) => a.id === id);
      const s = capabilityInfo(id, ask ? { hosts: ask.hosts, roots: ask.roots, mode: ask.mode } : {}).sentence;
      return s.charAt(0).toLowerCase() + s.slice(1);
    }),
    ...askWords(ids.filter((id) => !asks.some((a) => a.id === id))),
  ];
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** How long the turn in flight has run, in words, once it has run a few seconds: "12 s", "1 min 4 s". */
export function runFor(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** A quiet count of how long the change has been running. Starts when it mounts (one per turn), hidden for the first seconds. */
function RunClock() {
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (now - since < 3000) return null;
  return <span class="bd-turn-clock" aria-hidden="true">{runFor(now - since)}</span>;
}

/** The changes waiting their turn (Line up changes, Labs): numbered, each with Do next and Remove, and the hold line. */
function LineView({ line, running }: { line: ThreadLineUp; running: boolean }) {
  const { waiting, hold } = line;
  if (waiting.length === 0) return null;
  return (
    <section class="bd-line" aria-label="Changes lined up">
      <ol class="bd-line-list">
        {waiting.map((l, i) => {
          const about = l.pins.length > 0 && !l.said.startsWith(EACH_HEAD) ? l.pins.map((p) => pinLabel(p)) : [];
          return (
            <li key={l.id} data-flip-key={l.id} class="bd-line-row"><div class="bd-line-item">
              <span class="bd-line-n" aria-hidden="true">{i + 1}</span>
              <span class="bd-line-words">
                <span class="bd-line-said">{onOneLine(l.said)}</span>
                {about.length > 0 && <span class="bd-line-about muted small"><Icon name="cursor" size={12} />About {about.join(", ")}</span>}
              </span>
              {i > 0 && <Button kind="ghost" size="sm" onClick={() => line.onFront(l.id)} title="Make this the next change">Do next</Button>}
              <IconButton icon="x" size={12} label={`Remove “${onOneLine(l.said)}” from the line`} onClick={() => line.onRemove(l.id)} />
            </div></li>
          );
        })}
      </ol>
      {hold ? (
        <div class="bd-line-hold" role="status">
          <p>{holdLine(hold, waiting.length)}</p>
          <div class="bd-turn-foot">
            <Button size="sm" onClick={line.onGoOn} disabled={running}>Go on</Button>
            <Button kind="ghost" size="sm" onClick={line.onClear}>Clear</Button>
          </div>
        </div>
      ) : (
        <p class="bd-line-note muted small">
          {running ? "These start one by one when this change is done." : "Starting the next change…"}
          {waiting.length > 1 && <Button kind="ghost" size="sm" class="bd-line-together" onClick={line.onTogether} title="Make them as one change">Do them together</Button>}
        </p>
      )}
    </section>
  );
}

function TurnView({ turn, version, last, current, undone, published, problem, running, onUndo, onShowChanges, onGoTo, onFix, onFixLeft, onAnother, onReuse, onPutBack, onKeep, where }: {
  turn: Turn; version: number; last: boolean; current: boolean; undone: boolean; published?: boolean; problem?: string; running: boolean; onReuse?: () => void;
  onUndo?: () => void; onShowChanges?: (turn: Turn) => void; onGoTo?: () => void; onFix?: () => void; onFixLeft?: (ask: string) => void; onAnother?: () => void;
  /** Writes an ask for what the change took away into the box. Nothing is sent. */
  onPutBack?: () => void;
  /** Writes the ask that keeps what people would no longer see. Nothing is sent. */
  onKeep?: () => void;
  where?: ThreadWhere;
}) {
  const reply = turn.say || (turn.status === "stopped" ? "Stopped." : "Updated your app.");
  const failed = last && current && turn.status === "failed";
  // The version runs, but Builder used it and found something that does not work.
  const left = current && turn.status !== "failed" ? [...new Set((turn.left ?? []).map((l) => problemWords(l)))] : [];
  const asked = splitPointed(turn.ask);
  const changed = turn.parent !== turn.sha;
  // Undo, Redo and Go back: the words that say which version is on screen settle in where they now stand.
  const state = useRef<HTMLSpanElement>(null);
  useActedSettle(state, current);
  return (
    <article data-flip-key={turn.id} class={`bd-turn${undone ? " bd-turn-undone" : ""}`} aria-label={asked.said.trim() ? `You asked: ${asked.said.trim()}` : undefined} aria-current={current ? "step" : undefined}>
      <div class="bd-turn-askrow">
        {onReuse && asked.said.trim() && <span class="bd-turn-reuse"><IconButton icon="edit" size={12} label="Put this ask back in the box" onClick={onReuse} /></span>}
        <p class="bd-turn-ask">{asked.said}</p>
      </div>
      {!asked.said.startsWith(EACH_HEAD) && <PointedLine names={asked.pointed} />}
      <p class="bd-turn-say bd-turn-line"><span class="bd-turn-mark agent" aria-hidden="true"><Icon name="agent" size={14} /></span><span>{reply}</span></p>
      {where && (
        <p class="bd-turn-where muted small">
          <span>{where.words}</span>
          <Button kind="ghost" size="sm" onClick={where.onShow} disabled={running} title="Builder's pointer shows each place in your app again">Show me</Button>
        </p>
      )}
      {/* A change that took away more than it was asked to says so, once it is there to be seen. */}
      {turn.gone?.length && !undone ? (
        <p class="bd-turn-where bd-turn-gone muted small">
          <span>This change also took away {andList(turn.gone)}.</span>
          {onPutBack && <Button kind="ghost" size="sm" onClick={onPutBack} disabled={running} title="Writes the ask in the box for you to send">{turn.gone.length > 1 ? "Put them back" : "Put it back"}</Button>}
        </p>
      ) : null}
      {turn.said && !undone && <SaidOf said={turn.said} busy={running} {...(onKeep ? { onKeep } : {})} />}
      <PlanView plan={turn.plan} />
      {failed && (
        <div class="bd-turn-problem">
          <p class="bd-turn-line"><span class="bd-turn-mark warn" aria-hidden="true"><Icon name="warn" size={14} /></span><span title={problem}>{problem ? `Something's still wrong: ${problemWords({ message: problem })}` : "Something's still wrong."}</span></p>
          <div class="bd-turn-foot">
            {onFix && <Button size="sm" onClick={onFix} disabled={running}>Try to fix it</Button>}
            {onUndo && <Button kind="ghost" size="sm" onClick={onUndo} disabled={running}>Undo this</Button>}
          </div>
        </div>
      )}
      {left.length > 0 && (
        <div class="bd-turn-problem">
          <p class="bd-turn-line"><span class="bd-turn-mark warn" aria-hidden="true"><Icon name="warn" size={14} /></span><span>{left.length === 1 ? "One thing doesn't work yet" : `${left.length} things don't work yet`}: {left.map((words) => words.replace(/\.$/, "")).join("; ")}.</span></p>
          {onFixLeft && (
            <div class="bd-turn-foot">
              <Button size="sm" onClick={() => onFixLeft(`Fix what doesn't work yet: ${left.join(" ")}`)} disabled={running}>Fix it</Button>
            </div>
          )}
        </div>
      )}
      {/* One quiet line per change: which version it made, when, and what only the chat can do with it. Undo is the header's. */}
      <div class="bd-turn-meta">
        <span class="bd-turn-version num">Version {version}</span>
        {(current || undone) && <span ref={state} class="bd-turn-state">{current ? "On screen" : "Undone"}</span>}
        {published && <span class="bd-turn-state" title="The version people have">Published</span>}
        {turn.at > 0 && (
          <time class="bd-turn-when" dateTime={new Date(turn.at).toISOString()} title={new Date(turn.at).toLocaleString()}>{ago(turn.at)}</time>
        )}
        <span class="bd-turn-acts">
          {onShowChanges && changed && <button type="button" class="bd-turn-act" onClick={() => onShowChanges(turn)}>Show changes</button>}
          {onGoTo && (undone
            ? <button type="button" class="bd-turn-act" aria-label="Bring back this version" title={`Bring back version ${version}`} onClick={onGoTo} disabled={running}>Bring back</button>
            : <button type="button" class="bd-turn-act" aria-label="Go back to this version" title={`Go back to version ${version}. Later versions are kept.`} onClick={onGoTo} disabled={running}>Go back</button>)}
          {onAnother && <button type="button" class="bd-turn-act" onClick={onAnother} disabled={running}>Try another way</button>}
        </span>
      </div>
    </article>
  );
}

/** Turns kept open at the end of a long chat, and how many there must be before the older ones fold. */
const SHOWN_TURNS = 4;
const FOLD_FROM = 7;

/**
 * How many turns at the start of the chat are folded into one line. None in a short chat. The turn on screen is never folded,
 * nor any after it: going back a long way opens the chat from there.
 */
export function foldedTurns(count: number, head: number): number {
  if (count < FOLD_FROM) return 0;
  return Math.min(count - SHOWN_TURNS, Math.max(0, head));
}

/** One of the older changes: a line, and the change in full while it is open. */
function EarlierTurn({ turn, n, open, onToggle, view }: { turn: Turn; n: number; open: boolean; onToggle: () => void; view: () => ComponentChildren }) {
  const row = useRef<HTMLLIElement>(null);
  const pressed = useUnfold(row, open);
  return (
    <li ref={row}>
      <button type="button" class="bd-earlier-row" aria-expanded={open} onClick={() => { pressed(); onToggle(); }}>
        <span class="bd-earlier-n num">{n}</span><span class="ell">{onOneLine(splitPointed(turn.ask).said) || turn.say}</span>
      </button>
      {open && view()}
    </li>
  );
}

/** What the next change does to the versions after the one on screen: they leave the chat and stay in History, and this says so before it is sent. */
export function goingLine(now: number, count: number): string | null {
  const from = now + 1;
  if (now < 1 || from > count) return null;
  return `Your next change starts from version ${now}. ${from === count ? `Version ${count} stays` : `Versions ${from} ${count === from + 1 ? "and" : "to"} ${count} stay`} in History.`;
}

/** The older changes of a long chat, one line each: the version and what was asked. A press opens that change in full. */
function EarlierTurns({ turns, view }: { turns: readonly Turn[]; view: (i: number) => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLElement>(null);
  const pressed = useUnfold(box, open);
  const toggle = (id: string) => setShown((was) => { const next = new Set(was); if (!next.delete(id)) next.add(id); return next; });
  return (
    // Inside the chat's live log: opening an old change is the person's own press, so it is not read out like news.
    <section ref={box} class="bd-earlier" aria-label="Earlier changes" aria-live="off">
      <button type="button" class="bd-earlier-head" aria-expanded={open} onClick={() => { pressed(); setOpen(!open); }}>
        <Icon name={open ? "down" : "right"} size={12} />{turns.length} earlier changes
      </button>
      {open && (
        <ol class="bd-earlier-list">
          {turns.map((t, i) => (
            <EarlierTurn key={t.id} turn={t} n={numberAt({ turns }, i)} open={shown.has(t.id)} onToggle={() => toggle(t.id)} view={() => view(i)} />
          ))}
        </ol>
      )}
    </section>
  );
}

/** A question answered without changing the app (Ask without changing, Labs). */
function AskedView({ asked, busy, onUse }: { asked: Asked; busy: boolean; onUse: (change: string) => void }) {
  return (
    <article class="bd-turn bd-asked">
      <p class="bd-turn-ask">{!asked.told && <span class="bd-asked-tag">Question</span>}{asked.q}</p>
      <p class="bd-asked-say">{asked.say}</p>
      {asked.change && (
        <div class="bd-asked-change">
          <p><span class="muted">A change that would help:</span> {asked.change}</p>
          <Button size="sm" onClick={() => onUse(asked.change ?? "")} disabled={busy}>Put in the box</Button>
        </div>
      )}
      <p class="muted small">Nothing in your app changed.</p>
    </article>
  );
}

/** App first: the version on screen in one line, over the box: what Builder said, which version it is, and what can be seen of it. */
function DockedTurn({ turn, version, count, newest, first, onShowChanges, where, onClose, closing = { icon: "down", label: "Back to the app" } }: {
  /** `first`: the version the app began with, which changed nothing before it. */
  turn: Turn; version: number; /** How many versions there are, with those undone. */ count: number; newest: boolean; first: boolean; onShowChanges?: (turn: Turn) => void; where?: ThreadWhere; onClose?: () => void; closing?: { icon: "down" | "x"; label: string };
}) {
  return (
    <article class="bd-dock-turn" aria-label={`Version ${version}, on screen`}>
      <span class="bd-turn-mark ok" aria-hidden="true"><Icon name="check" size={14} /></span>
      <p class="bd-turn-say">{turn.say || (turn.status === "stopped" ? "Stopped." : splitPointed(turn.ask).said)}</p>
      <span class="bd-dock-meta">
        <span class="num">Version {version}{newest ? "" : ` of ${count}`}</span>
        {where && <button type="button" class="bd-turn-act" onClick={where.onShow}>Show me</button>}
        {onShowChanges && !first && turn.parent !== turn.sha && <button type="button" class="bd-turn-act" onClick={() => onShowChanges(turn)}>Show changes</button>}
      </span>
      {onClose && <IconButton icon={closing.icon} size={14} label={closing.label} onClick={onClose} />}
    </article>
  );
}

/** What the person asked for, oldest first, in their words (not where they pointed), to bring back into the box. The same ask twice in a row counts once. */
export function pastAsks(asks: readonly string[]): string[] {
  return asks.map((a) => splitPointed(a).said.trim()).filter((a, i, all) => a !== "" && a !== all[i - 1]);
}

/**
 * Whether Up (or Down) in a box that shows an earlier ask goes on to the next one, or is left to move the caret: on a line with
 * another above (below) it, or from the middle of a line that may wrap, it is the caret's.
 */
export function leavesText(text: string, from: number, to: number, up: boolean): boolean {
  if (from !== to || (up ? text.slice(0, from) : text.slice(from)).includes("\n")) return false;
  return text.includes("\n") || from === 0 || from === text.length;
}

/** The words last handed in to a box. Kept outside the component, since the chat goes away while another screen shows. */
let lastHandedIn = "";

/**
 * What the box holds once `ask` is handed in. Words handed in before and left as they were are replaced; words the person
 * typed stay, with the new ones on a line under them. A box that already has the ask in it stays as it is.
 */
export function handIn(text: string, ask: string): string {
  const kept = lastHandedIn && text.endsWith(lastHandedIn) ? text.slice(0, text.length - lastHandedIn.length).trimEnd() : text.trimEnd();
  if (kept.includes(ask.trim())) return text;
  lastHandedIn = ask;
  return kept ? `${kept}\n${ask}` : ask;
}

/** The chat beside the app (build plan §2 Thread): each ask, what came of it, and the box for the next one. */
export function Thread({ turns, head, running, problem, onSend, onStop, onUndo, onShowChanges, published, canGoTo, onGoTo, onFix, onFixLeft, onAllow, onNotNow, waiting, only, saidFoot, offer, keepTheirs, suggestions = FOLLOW_UPS, ideas, onPass, onMakeIdea, pins, onUnpin, onPin, onAnother, notes, rules, style, fill: fillAsk, onFilled, words, origin, top, ask, lineUp, question: planQuestion, where, stopped, unsent, cutOff: cutAsk, cutShort, docked = false, apart = false, told = false, atOnce }: ThreadProps) {
  const answers = ask?.asked ?? atOnce;
  const [text, setText] = useState(() => words?.get() || words?.kept || "");
  const wordsRef = useRef(words);
  wordsRef.current = words;
  useEffect(() => { wordsRef.current?.set(text); }, [text]);
  useEffect(() => { if (words?.kept && !text) setText(words.kept); }, [words?.kept]);
  const lineFull = (lineUp?.waiting.length ?? 0) >= MAX_LINED_UP;
  // Nothing more can be asked for until the change that runs is done, or one of those in line has started.
  const waits = running !== undefined && (!lineUp || lineFull);
  const sendNow = (ask: string) => {
    if (waits) return;
    // Line up changes (Labs): while a change runs, the next one waits in line under it.
    if (running) lineUp?.onLineUp(ask);
    else onSend(ask);
  };
  // Parts that say what should change about them are an ask by themselves, with or without words in the box.
  const noted = (pins ?? []).filter((p) => p.said).length;
  const send = () => {
    const ask = text.trim();
    if ((!ask && !noted) || waits) return;
    setText("");
    sendNow(ask);
  };
  // Ask without changing (Labs): the words go as a question; nothing in the app changes.
  const question = () => {
    const q = text.trim();
    if (!q || !ask || ask.answering || running) return;
    setText("");
    ask.onAsk(q);
  };
  // Stop hands the ask back, ahead of anything typed since, so nothing the person wrote is lost.
  const stop = () => {
    if (!running) return;
    onStop();
    handBack();
  };
  const handBack = () => {
    if (!running || told) return; // Told: words the person did not write.
    // The words only: what was pointed at stays pinned above the box.
    const said = splitPointed(running.ask).said;
    setText(text.trim() ? `${said}\n${text}` : said);
  };
  const boxRef = useEnterSend(send);
  // An earlier ask or a suggested change takes the place of what is in the box; the person's own words can be put back.
  const { replace, undo: putBack } = useReplace(text, setText, boxRef);
  // A button that goes once it is pressed (Allow, Undo, Go back, a pin or a line taken out) hands the keyboard to the box.
  const chat = useRef<HTMLElement>(null);
  useKeepFocus(chat, () => chat.current?.querySelector<HTMLElement>(".bd-thread-composer textarea"), { only: ".bd-turn-foot, .bd-turn-acts, .bd-turn-problem, .bd-pins, .bd-notes-offer, .bd-line, .bd-next, .bd-thread-send" });
  // Up in an empty box brings back the last thing asked, to send again or tweak, the way a terminal recalls a command. Up again
  // goes to older ones and Down comes back, as far as the empty box. Once the words are changed they are the person's own, and
  // both keys only move in them.
  const recalled = useRef<{ at: number; text: string } | null>(null);
  const onBoxKey = (e: KeyboardEvent) => {
    // Esc in the box while a change is being made stops it, as in most chat apps; what was asked comes back into the box.
    if (e.key === "Escape" && running && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); e.stopPropagation(); stop(); return; }
    const up = e.key === "ArrowUp";
    if ((!up && e.key !== "ArrowDown") || e.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!(e.target instanceof HTMLTextAreaElement)) return;
    const area = e.target;
    const from = text && recalled.current?.text === text ? recalled.current : null;
    if (text ? !from || !leavesText(text, area.selectionStart, area.selectionEnd, up) : !up) return;
    const asks = pastAsks([...turns.map((t) => t.ask), ...(running ? [running.ask] : unsent ? [unsent.ask] : cutAsk ? [cutAsk.ask] : [])]);
    const at = (from?.at ?? asks.length) + (up ? -1 : 1);
    // Past the oldest there is nothing; past the newest is the empty box it began from.
    if (at < 0) return;
    e.preventDefault();
    const next = asks[at] ?? "";
    recalled.current = next ? { at, text: next } : null;
    // Words the person had just cleared can still be put back.
    if (putBack) replace(next); else setText(next);
    requestAnimationFrame(() => { area.setSelectionRange(next.length, next.length); });
  };
  const pinned = pins ?? [];
  // A new pin means the next words are about it, so the box takes focus (without scrolling the page) when one is added.
  const pinCount = pinned.length;
  const lastPins = useRef(pinCount), asked = pinned.filter((p) => p.by).length, lastAsked = useRef(asked);
  useEffect(() => {
    // One that says it already leaves the person where they are, to press the next; what a teammate asked for is read and sent here.
    if ((pinCount > lastPins.current && !pinned[pinCount - 1]?.said) || asked > lastAsked.current) boxRef.current?.querySelector("textarea")?.focus({ preventScroll: true });
    lastPins.current = pinCount;
    lastAsked.current = asked;
  }, [pinCount, asked, boxRef]);

  const { logRef, below, toNewest } = useNewestLine(
    // What the person did, or has to answer: always brought into view. A change that starts from the line by itself is neither.
    [lineUp?.lifted ? undefined : running?.ask, running?.saidAsks, running?.approval, running?.uses, waiting?.say, lineUp?.waiting[lineUp.waiting.length - 1]?.id, planQuestion?.questions],
    [turns.length, running?.progress, running?.said, problem, lineUp?.hold, unsent?.message, cutAsk?.ask, cutAsk?.why, stopped, ask?.answering?.soFar, answers?.length],
  );
  // The box under the app and the column beside it show different lengths of the same chat: each opens at its end.
  useLayoutEffect(toNewest, [docked, toNewest]);
  // The changes in line come, go and change places as the person asks. The chat ends with them, so what stands above them in it
  // is followed too: taking one out brings the whole chat down, not only the rows.
  useListMotion(logRef, (lineUp?.waiting ?? []).map((l) => l.id));

  // What was just sent settles into its place in the chat, also when it answers Builder's question. One that waited in line
  // starts by itself, and one the screen opened with came with the screen.
  const sentRef = useRef<HTMLElement>(null);
  useActedSettle(sentRef, running?.ask);
  // The first part pointed at settles in with its quick changes; after that each part comes and goes in the row.
  const pinBox = useRef<HTMLDivElement>(null);
  const pinRow = useRef<HTMLUListElement>(null);
  useActedSettle(pinBox, pinCount > 0);
  useListMotion(pinRow, pinned.map((p) => p.path));

  const lastIndex = turns.length - 1;
  const last = turns[lastIndex];
  // Follow-ups only after a change that worked and is the one on show, and only while the box is empty; never one the person
  // has already asked for here (ideas for the app leave those out themselves). A selected part has quick changes of its own, and
  // what does not work yet comes before anything new.
  const offerNow = !running && last !== undefined && head === lastIndex && last.status === "done" && !last.left?.length && !text.trim() && pinned.length === 0;
  const chips = offerNow && !ideas && !unsent ? freshFollowUps(suggestions, turns.map((t) => splitPointed(t.ask).said)) : [];
  // The reason for the idea in the box, shown above it until the words are changed.
  const [filled, setFilled] = useState<Pick<Idea, "ask" | "why"> | null>(null);
  const why = filled?.why && text === filled.ask ? filled.why : "";
  const fill = (idea: Pick<Idea, "ask" | "why">) => {
    replace(idea.ask);
    setFilled(idea);
  };
  // Words handed in from outside the chat (a note that came back, a part to change from About this app): they wait for Send.
  // What the person typed is never lost: `handIn` says what the box holds after it.
  const fillKey = fillAsk?.key;
  const fillRef = useRef(fillAsk);
  fillRef.current = fillAsk;
  const onFilledRef = useRef(onFilled);
  onFilledRef.current = onFilled;
  useEffect(() => {
    const fillAsk = fillRef.current;
    if (fillKey === undefined || !fillAsk) return;
    setText(handIn(text, fillAsk.ask));
    onFilledRef.current?.(fillKey);
    setFilled(null);
    boxRef.current?.querySelector("textarea")?.focus({ preventScroll: true });
    // Only a new key fills the box again; the words in it are the person's from then on.
  }, [fillKey, boxRef]);
  const folded = foldedTurns(turns.length, head);
  const going = running ? null : goingLine(numberAt({ turns }, head), numberAt({ turns }, lastIndex));
  /** Turn `i` in full, with the questions asked after it. */
  const turnAt = (i: number): ComponentChildren => {
    const turn = turns[i];
    if (!turn) return null;
    return [
      <TurnView key={turn.id} turn={turn} version={numberAt({ turns }, i)} last={i === lastIndex} current={i === head} undone={i > head} published={turn.id === published} problem={problem}
        running={running !== undefined} onUndo={onUndo} onShowChanges={onShowChanges} onFix={onFix} onFixLeft={onFixLeft}
        onGoTo={onGoTo && canGoTo?.(i) ? () => onGoTo(i) : undefined}
        onReuse={() => fill({ ask: splitPointed(turn.ask).said, why: "" })}
        {...(onAnother && i === head && turn.status !== "failed" ? { onAnother } : {})}
        {...(turn.gone?.length && i === head ? { onPutBack: () => fill({ ask: putBackAsk(turn.gone ?? []), why: "" }) } : {})}
        {...(keepTheirs && turn.said?.goes && i === head ? { onKeep: () => fill({ ask: keepTheirs, why: "" }) } : {})}
        {...(where && i === head && turn.sha === where.sha ? { where } : {})} />,
      ...(answers ?? []).map((a, k) => (a.after === i + 1 || (i === lastIndex && a.after > turns.length)
        ? <AskedView key={`asked-${k}`} asked={a} busy={running !== undefined} onUse={(c) => fill({ ask: c, why: "" })} />
        : null)),
    ];
  };
  // App first: what keeps the box open. What Builder just answered stays until the person goes back to the app (the window's
  // focus moves into its frame) or presses Close.
  const [inside, setInside] = useState(false);
  const [fresh, setFresh] = useState(false);
  const seen = useRef(turns.length);
  useEffect(() => {
    if (turns.length > seen.current) setFresh(true);
    seen.current = turns.length;
  }, [turns.length]);
  useEffect(() => {
    if (!docked) return;
    const away = () => { if (document.activeElement instanceof HTMLIFrameElement) { setFresh(false); setInside(false); } };
    // Saved data stands where the app does (DataView.tsx) and says when the person is in it.
    const data = () => { setFresh(false); setInside(false); };
    window.addEventListener("blur", away);
    window.addEventListener("bd:in-data", data);
    return () => { window.removeEventListener("blur", away); window.removeEventListener("bd:in-data", data); };
  }, [docked]);
  // Read in the chat, it need not be said again over the app.
  useEffect(() => { if (!apart && !docked) setFresh(false); }, [apart, docked]);
  const cutOff = running || planQuestion ? undefined : cutAsk;
  const failedNow = last !== undefined && head === lastIndex && last.status === "failed" && !running;
  const wasStopped = stopped === true && !running && !unsent && !waiting && !planQuestion && !cutOff;
  const held = ((running !== undefined || wasStopped || failedNow || unsent !== undefined || cutOff !== undefined || waiting !== undefined) && !told) || running?.saidAsks === true || running?.uses !== undefined || (running?.approval?.length ?? 0) > 0 || planQuestion !== undefined || pinned.length > 0 || text.trim() !== ""
    || ask?.answering !== undefined || ask?.problem !== undefined || (lineUp?.waiting.length ?? 0) > 0;
  const open = !docked || held || inside || (fresh && !told);
  const close = () => {
    setFresh(false);
    setInside(false);
    const at = document.activeElement;
    if (at instanceof HTMLElement && chat.current?.contains(at)) at.blur();
  };
  const latest = answers?.filter((a) => a.after >= turns.length) ?? [];
  const dockLog = !docked ? null : (
    <>
      {failedNow ? turnAt(lastIndex) : last && !running && !planQuestion && !unsent && !cutOff && !waiting && (
        <DockedTurn turn={turns[head] ?? last} version={numberAt({ turns }, turns[head] ? head : lastIndex)} count={numberAt({ turns }, lastIndex)} newest={head === lastIndex} first={head <= 0} onShowChanges={onShowChanges}
          {...(where && turns[head]?.sha === where.sha ? { where } : {})} onClose={held ? undefined : close} />
      )}
      {/* Said over the app too: something people put in would no longer show. */}
      {!failedNow && !running && !planQuestion && !unsent && !cutOff && turns[head]?.said?.goes && (
        <SaidOf said={turns[head].said} busy={false} {...(keepTheirs ? { onKeep: () => fill({ ask: keepTheirs, why: "" }) } : {})} />
      )}
      {!failedNow && latest.slice(-1).map((a) => <AskedView key={a.q} asked={a} busy={running !== undefined} onUse={(c) => fill({ ask: c, why: "" })} />)}
    </>
  );
  return (
    // A press beside the words must not take the focus out of the docked box, which would close it under the pointer.
    <section ref={chat} class={docked ? "bd-thread bd-docked" : "bd-thread"} aria-label="Chat" {...(docked ? { "data-open": open ? "true" : "false" } : {})}
      onFocusCapture={() => setInside(true)}
      onBlurCapture={(e) => { if (!(e.relatedTarget instanceof Node && chat.current?.contains(e.relatedTarget))) setInside(false); }}
      onMouseDown={docked ? (e) => { if (e.target instanceof Element && !e.target.closest("textarea,input,.bd-turn-say,.bd-asked-say")) e.preventDefault(); } : undefined}
      onKeyDown={docked ? (e) => { if (e.key === "Escape" && !e.defaultPrevented && !held) { e.preventDefault(); close(); } } : undefined}>
      <div class="bd-thread-card">
      {top}
      {!docked && origin}
      <div class="bd-thread-log" role="log" aria-live="polite" ref={logRef}>
        {docked ? dockLog : <>
          {folded > 0 && <EarlierTurns key={turns[0]?.id} turns={turns.slice(0, folded)} view={turnAt} />}
          {turns.slice(folded).map((_, k) => turnAt(folded + k))}
        </>}
        {ask?.answering && (
          // The answer is written word by word: silent here, and read once when it takes its place in the chat.
          <article class="bd-turn bd-asked" aria-busy="true" aria-live="off" aria-label={`You asked: ${ask.answering.q}`}>
            <p class="bd-turn-ask"><span class="bd-asked-tag">Question</span>{ask.answering.q}</p>
            {ask.answering.soFar
              ? <p class="bd-asked-say">{ask.answering.soFar}</p>
              : <p class="bd-turn-progress mini-shimmer">Reading your app…</p>}
            <div class="bd-turn-foot"><Button kind="ghost" size="sm" onClick={ask.onStop}>Stop</Button></div>
          </article>
        )}
        {ask?.problem && !ask.answering && <p class="bd-asked-problem" role="status">{ask.problem}</p>}
        {offer && offerNow && !unsent && !cutOff && !waiting && (
          <div class="bd-turn-line bd-offer"><span class="bd-turn-mark" aria-hidden="true"><Icon name="users" size={14} /></span><p class="muted">{offer.text}</p><Button kind="ghost" size="sm" onClick={offer.onPress}>{offer.label}</Button></div>
        )}
        {offerNow && ideas && !unsent && !cutOff && !waiting && (
          <NextIdeas key={last.id} ideas={ideas} short={docked} onMake={(idea) => { if (!onMakeIdea?.(idea)) sendNow(idea.ask); }} onWords={fill} {...(onPass ? { onPass } : {})} />
        )}
        {chips.length > 0 && !cutOff && !waiting && (
          <ChipGroup class="bd-turn-next" label="Ideas for a next change">
            {chips.map((ask) => <Chip key={ask} size="sm" onClick={() => fill({ ask, why: "" })}>{ask}</Chip>)}
          </ChipGroup>
        )}
        {running && (
          <article ref={sentRef} key={running.ask} data-flip-key="running" class={`bd-turn${lineUp?.lifted ? " bd-turn-lifted" : ""}`} aria-busy="true">
            <p class="bd-turn-ask">{splitPointed(running.ask).said}</p>
            {!splitPointed(running.ask).said.startsWith(EACH_HEAD) && <PointedLine names={splitPointed(running.ask).pointed} />}
            {/* The kit's shimmer says "still working" without a spinner; under reduced motion it is plain muted text. The clock
                beside it says the change is alive when one step takes long (affectUI's Thinking State keeps the same count). */}
            {only && !running.said && <p class="bd-turn-line muted" role="status"><span class="bd-turn-mark" aria-hidden="true"><Icon name="users" size={14} /></span><span>{only}</span></p>}
            {running.said && <SayFirst said={running.said} asks={running.saidAsks === true} {...(saidFoot ? { foot: saidFoot } : {})} onGoOn={onAllow} onNotNow={() => { onNotNow?.(); handBack(); }} />}
            {running.done && running.done.length > 0 && (
              <ul class="bd-turn-done" aria-label="Done so far">
                {running.done.map((line, i) => <li key={`${i} ${line}`}><Icon name="check" size={12} /><span>{line}</span></li>)}
              </ul>
            )}
            {running.progress && !running.saidAsks && <div class="bd-turn-run"><p class="bd-turn-progress mini-shimmer">{runLine(running)}</p><RunClock /></div>}
            {running.progress && running.quiet && <p class="bd-turn-quiet muted" role="status">{QUIET_LINE}</p>}
            <PlanView plan={running.plan} />
            {running.uses && (
              <div class="bd-turn-cap">
                <p>{running.uses}{running.usesWeb ? " Mini asks you once more when the app first opens." : ""}</p>
                <div class="bd-turn-foot">
                  <Button size="sm" onClick={onAllow}>Allow</Button>
                  <Button kind="ghost" size="sm" onClick={onNotNow}>Not now</Button>
                </div>
              </div>
            )}
            {running.approval && running.approval.length > 0 && (
              <div class="bd-turn-cap">
                <p>{turns.length === 0 ? running.asks?.length ? "This app will be able to" : "This app wants to" : "This change lets the app"} {capsSentence(running.approval, running.asks)}.{running.approval.some(isReachAsk) ? " Allow it only if that is what you asked for." : ""}</p>
                {/* The app's own reason for each thing that reaches outside it, and a mark in words on what deserves a second look. */}
                {(running.asks ?? []).filter((a) => a.reason.trim()).map((a) => {
                  const info = capabilityInfo(a.id, { hosts: a.hosts, roots: a.roots, mode: a.mode });
                  return (
                    <p key={a.id} class="muted small">
                      {info.title}: {a.reason.trim()} {info.sensitive && <Pill kind="warn">Look closely</Pill>}
                    </p>
                  );
                })}
                <div class="bd-turn-foot">
                  <Button size="sm" onClick={onAllow}>Allow</Button>
                  <Button kind="ghost" size="sm" onClick={onNotNow}>Not now</Button>
                </div>
              </div>
            )}
          </article>
        )}
        {planQuestion && !running && (
          <article class="bd-turn bd-turn-question">
            <p class="bd-turn-ask">{splitPointed(planQuestion.ask).said}</p>
            <FirstQuestions questions={planQuestion.questions} picks={planQuestion.picks} onPick={planQuestion.onPick} onSkip={planQuestion.onSkip} />
          </article>
        )}
        {cutShort && !running && last && head === lastIndex && !unsent && !cutOff && (
          <p class="bd-turn-line bd-turn-stopped muted" role="status"><span class="bd-turn-mark" aria-hidden="true"><Icon name="info" size={14} /></span><span>Your AI model stopped answering during the last checks, so they were left out. The app starts, and it is kept.</span></p>
        )}
        {cutOff && (cutOff.words || cutOff.why !== "stopped") && (
          <article class="bd-turn bd-turn-unsent" role="status">
            {/* Stopped by the person: the words are in the box again. */}
            {cutOff.why !== "stopped" && <>
              <p class="bd-turn-ask">{splitPointed(cutOff.ask).said}</p>
              {!splitPointed(cutOff.ask).said.startsWith(EACH_HEAD) && <PointedLine names={splitPointed(cutOff.ask).pointed} />}
            </>}
            {cutOff.words ? (
              <div class="bd-turn-problem">
                <p class="bd-turn-line"><span class={`bd-turn-mark${cutOff.why === "failed" ? " warn" : ""}`} aria-hidden="true"><Icon name={cutOff.why === "failed" ? "warn" : "info"} size={14} /></span><span><b>{cutOff.words.head}.</b> {cutOff.words.body}</span></p>
                <div class="bd-turn-foot">
                  <Button size="sm" onClick={cutOff.onGoOn}>Go on</Button>
                  {cutOff.why !== "stopped" && <Button kind="ghost" size="sm" onClick={() => fill({ ask: splitPointed(cutOff.ask).said, why: "" })}>Change what I asked</Button>}
                  <Button kind="ghost" size="sm" onClick={cutOff.onDiscard} title="Builder forgets what it had of this change. Your app stays as it is.">Discard</Button>
                </div>
              </div>
            ) : !docked && <p class="bd-turn-line muted"><span class="bd-turn-mark" aria-hidden="true"><Icon name="info" size={14} /></span><span>There is no app yet. Go on picks it up where it stopped.</span></p>}
          </article>
        )}
        {wasStopped && (
          <p class="bd-turn-line bd-turn-stopped muted" role="status"><span class="bd-turn-mark" aria-hidden="true"><Icon name="info" size={14} /></span><span>You stopped this change. Your app is as it was, and your words are in the box.</span></p>
        )}
        {waiting && !running && (
          <article class="bd-turn bd-turn-unsent" role="status">
            <p class="bd-turn-ask">{splitPointed(waiting.ask).said}</p>
            {!splitPointed(waiting.ask).said.startsWith(EACH_HEAD) && <PointedLine names={splitPointed(waiting.ask).pointed} />}
            <ApartFirst view={waiting} onNotNow={() => { waiting.onNotNow(); fill({ ask: splitPointed(waiting.ask).said, why: "" }); }} />
          </article>
        )}
        {unsent && !running && !planQuestion && (
          <article class="bd-turn bd-turn-unsent" role="status">
            <p class="bd-turn-ask">{splitPointed(unsent.ask).said}</p>
            {!splitPointed(unsent.ask).said.startsWith(EACH_HEAD) && <PointedLine names={splitPointed(unsent.ask).pointed} />}
            {/* No app yet: the stage says what happened, with the ways on. Under it the box only keeps the words. */}
            {unsent.onRetry ? (
              <div class="bd-turn-problem">
                <p class="bd-turn-line"><span class="bd-turn-mark warn" aria-hidden="true"><Icon name="warn" size={14} /></span><span><b>That change didn't go through.</b> {plainFailure(unsent.message)}</span></p>
                <div class="bd-turn-foot">
                  <Button size="sm" onClick={unsent.onRetry}>Try again</Button>
                  <Button kind="ghost" size="sm" onClick={() => fill({ ask: splitPointed(unsent.ask).said, why: "" })}>Change what I asked</Button>
                </div>
              </div>
            ) : !docked && <p class="bd-turn-line muted"><span class="bd-turn-mark warn" aria-hidden="true"><Icon name="warn" size={14} /></span><span>This didn't work, so there is no app yet.</span></p>}
          </article>
        )}
        {lineUp && <LineView line={lineUp} running={running !== undefined} />}
      </div>
      {apart && (
        <div class="bd-thread-news" role="status">
          {fresh && last && !running && !failedNow && !planQuestion && !unsent && !cutOff && !waiting && head === lastIndex && (
            <DockedTurn turn={last} version={numberAt({ turns }, lastIndex)} count={numberAt({ turns }, lastIndex)} newest first={lastIndex === 0} onShowChanges={onShowChanges}
              {...(where && last.sha === where.sha ? { where } : {})} onClose={() => { setFresh(false); boxRef.current?.querySelector("textarea")?.focus({ preventScroll: true }); }} closing={{ icon: "x", label: "Dismiss" }} />
          )}
        </div>
      )}
      {below && (
        <button type="button" class="bd-notes-line bd-newest" onClick={() => { toNewest(); boxRef.current?.querySelector("textarea")?.focus({ preventScroll: true }); }}>
          <Icon name="down" size={12} /><span class="ell">Go to the newest message</span>
        </button>
      )}
      {why && <p class="bd-idea-why"><Icon name="wand" size={12} />{why}</p>}
      {notes?.offer && (
        <div class="bd-notes-offer" role="status">
          <p>Keep “{notes.offer.note}” in mind for every change?</p>
          <div class="bd-turn-foot">
            <Button size="sm" onClick={notes.offer.onKeep}>Keep as a note</Button>
            <Button kind="ghost" size="sm" onClick={notes.offer.onSkip}>No thanks</Button>
          </div>
        </div>
      )}
      {style}
      {rules && (
        <button type="button" class={`bd-notes-line${rules.on ? " has-notes" : ""}`} onClick={rules.onOpen} title="See your team's rules for apps">
          <Icon name="users" size={12} /><span class="ell">{rules.line}</span>
        </button>
      )}
      {notes && (
        <button type="button" class={`bd-notes-line${notes.count > 0 ? " has-notes" : ""}`} onClick={notes.onOpen}
          title={notes.count > 0 ? "See or change the notes Builder keeps in mind" : undefined}>
          <Icon name="note" size={12} /><span class="ell">{notes.line}</span>
        </button>
      )}
      {going && <p class="bd-going muted small" role="status">{going}</p>}
      <div role="group" aria-label="Message the Builder" class="bd-thread-composer" ref={boxRef} aria-busy={running ? "true" : undefined} onKeyDown={onBoxKey}>
        {/* What was pointed at and its quick changes sit in the box's own frame: the next words are about them. */}
        {pinned.length > 0 && (
          <div ref={pinBox} class="bd-pins">
            {noted > 0 && (
              <div class="bd-pin-head">
                <span class="muted small">{noted === 1 ? "1 change to send" : `${noted} changes to send as one`}</span>
                {noted > 1 && onUnpin && <Button kind="ghost" size="sm" onClick={() => { for (const p of pinned) if (p.said) onUnpin(p.path); }}>Clear all</Button>}
              </div>
            )}
            <ul ref={pinRow} class="bd-pin-list" aria-label={noted > 0 ? "Changes to send" : "What you pointed at"}>
              {pinned.map((p, i) => p.said ? (
                <li key={p.path} data-flip-key={p.path} class="bd-pin-row">
                  <span class="bd-pin-n" aria-hidden="true">{i + 1}</span>
                  <button type="button" class="bd-pin-go" onClick={() => onPin?.(p.path)} disabled={!onPin || p.seek} title={p.seek ? "This part isn't on the screen that is open" : "Select this part again"}>
                    <span class="bd-pin-of muted small">{pinLabel(p)}{p.by && `, from ${p.by}`}</span>
                    <span class="bd-pin-said">{p.said}</span>
                  </button>
                  {onUnpin && <IconButton icon="x" size={12} label={`Take out the change to ${pinLabel(p)}`} onClick={() => onUnpin(p.path)} />}
                </li>
              ) : (
                <li key={p.path} data-flip-key={p.path} class="bd-pin">
                  <span class="bd-pin-n" aria-hidden="true">{i + 1}</span>
                  <span class="ell">{pinLabel(p)}</span>
                  {onUnpin && <IconButton icon="x" size={12} label={`Stop pointing at ${pinLabel(p)}`} onClick={() => onUnpin(p.path)} />}
                </li>
              ))}
            </ul>
            {noted === 0 && <fieldset class="bd-tweaks">
              <legend class="sr-only">Quick changes</legend>
              {tweaksForPins(pinned).map((t) => (
                <button key={t.label} type="button" class="bd-tweak" disabled={waits} title={t.ask}
                  onClick={() => sendNow(t.ask)}>{t.label}</button>
              ))}
            </fieldset>}
          </div>
        )}
        <TextArea ariaLabel={planQuestion && !running ? "Your answer" : "Ask for a change"} placeholder={running ? (lineUp ? (lineFull ? "Five changes are lined up; wait for one to start" : "Type the next change to line up") : "Type your next change while this one finishes") : planQuestion ? "Type your answer" : noted > 0 && noted === pinned.length ? "Anything else? You can leave this empty" : pinned.length > 0 ? (pinned.length - noted === 1 ? "What should change about it?" : "What should change about them?") : unsent && turns.length === 0 ? "Say it another way" : "Ask for a change"}
          rows={2} value={text} onInput={setText} />
        <div class="bd-thread-send" data-running={running ? "" : undefined}>
          {putBack ? <Button kind="ghost" size="sm" class="bd-ask-btn" title={shortcutTitle("Put back what you typed", "Mod+Z")} onClick={putBack}>Put back</Button>
            : text.trim() && <Button kind="ghost" size="sm" class="bd-ask-btn" title="Clear what you typed" onClick={() => replace("")}>Clear</Button>}
          <span class="grow" />
          {ask && !ask.answering && !running && text.trim() && (
            <Button kind="ghost" size="sm" class="bd-ask-btn" onClick={question}
              title="Ask about your app without changing it">Ask a question</Button>
          )}
          {running && lineUp && (text.trim() || noted > 0) && (
            <Button kind="ghost" size="sm" class="bd-ask-btn" onClick={send} disabled={lineFull} title="Start this change when the one running is done">Line up</Button>
          )}
          {running
            ? <IconButton icon="stop" label="Stop" onClick={stop} />
            : <IconButton icon="send" label={noted > 1 ? `Send ${noted} changes` : "Send"} onClick={send} disabled={!text.trim() && !noted} />}
        </div>
      </div>
      </div>
    </section>
  );
}
