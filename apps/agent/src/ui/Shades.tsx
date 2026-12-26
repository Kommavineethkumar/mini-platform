// Labs: Shades (app setting `labsShades`, off by default; Settings › Labs). The message box's states, after a design
// post ("50 shades of composer"): a live line over the box while a run goes, the request the run waits on docked there
// (answered in the shell's review, as from the card in the thread), what came of it for a moment after, dictation where
// the device offers speech recognition, Research and Ensemble as removable chips, and where the run works under the box.
// The pure part is shades.ts. Nothing here lets the agent do more: a request is reviewed exactly as before.
import { Button, Chip, Icon, shortcutTitle } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { RiskPill } from "./AskCard";
import { answerQuestion, inShell, reviewRequest } from "./askBridge";
import { openRequests } from "./common";
import type { Dictated } from "@mini/sdk/dictation";
import type { DictationWords } from "./dictationWords";
import { glide } from "./motion";
import type { Controller, UiState } from "./controller";
import { crewColor, crewOn } from "../core/crew";
import { DICTATE_CHORD, afterword, crewLine, dictationEndNote, dictationError, elapsed, endLine, joinDictation, latestRunId, nowLine, recognitionCtor, shadesOn, stepById, tidyDictation, type CrewLine, type Recognition, type RecognitionCtor } from "./shadesModel";

/** The lab's switch, followed live (a fake controller in a test, or an older SDK, reads as off). */
export function useShades(c: Controller): boolean {
  const mini = (c as Partial<Controller>).mini as { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown } | undefined;
  const [on, setOn] = useState(() => shadesOn(mini?.settings));
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setOn(shadesOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return on;
}

/** The newest card of a kind in the thread, brought into view (the card itself is where a question is answered). */
function showInThread(sel: string): void {
  const all = document.querySelectorAll<HTMLElement>(`.ag-thread ${sel}`);
  const el = all[all.length - 1];
  el?.scrollIntoView?.({ block: "center", behavior: glide() });
  el?.focus?.();
}

/** How long what came of a request stays on the line. */
export const AFTERWORD_MS = 6000;

/** The live line over the box: what the run is doing and for how long, or what it waits on from you. */
/** `quiet`: the live preview in the chat (Labs: Porthole) says what the run is doing, so the plain working line is left to it; a request
 *  waiting for you and what came of it still dock here. */
export function NowStrip({ c, s, quiet = false }: { c: Controller; s: UiState; quiet?: boolean }) {
  const runId = s.session.running ? s.session.runId : undefined;
  const run = runId ? s.runs[runId] : undefined;
  const line = nowLine(run);
  // The run you watched go, so that once it ends the box can say how it went (not for a chat opened after the fact).
  const watched = useRef<string | undefined>(undefined);
  if (runId) watched.current = runId;
  const [now, setNow] = useState(() => Date.now());
  const ticking = !!line;
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  // What came of a request or question the line showed: read from its step once it no longer waits, and said for a
  // moment (before the working line: it is the newer news).
  const shown = useRef<{ runId: string; stepId: string; ask: boolean } | undefined>(undefined);
  const [after, setAfter] = useState<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const waiting = line && (line.kind === "request" || line.kind === "ask") ? line : undefined;
  const waitingId = waiting?.stepId;
  const waitingAsk = waiting?.kind === "ask";
  useEffect(() => {
    const prev = shown.current;
    if (waitingId && runId) {
      shown.current = { runId, stepId: waitingId, ask: waitingAsk };
      clearTimeout(timer.current);
      setAfter(undefined);
      return;
    }
    if (!prev) return;
    shown.current = undefined;
    const said = afterword(stepById(s.runs[prev.runId], prev.stepId), prev.ask);
    if (!said) return;
    setAfter(said);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAfter(undefined), AFTERWORD_MS);
  }, [waitingId, runId]);
  if (line?.kind === "request") {
    return (
      <section class="ag-shade-now wait" role="status" aria-label={`Waiting for you: ${line.text}`}>
        <Icon name="hand" size={14} color="var(--warn-ink)" />
        <span class="ag-shade-k">Waiting for you</span>
        <span class="ag-shade-t" title={line.text}>{line.text}</span>
        <RiskPill risk={line.risk} />
        <span class="ag-shade-time" aria-hidden="true">{elapsed(now - line.since)}</span>
        <span style={{ flex: 1 }} />
        <Button size="sm" kind="ghost" onClick={() => showInThread(".req-card")}>Show</Button>
        <Button size="sm" kind="primary" label={`Review: ${line.text}`} onClick={() => reviewRequest(c, line.request)}>Review</Button>
      </section>
    );
  }
  if (line?.kind === "ask") {
    const step = stepById(run, line.stepId);
    return <AskLine key={JSON.stringify([run?.id, line.stepId, step?.request])} c={c} line={line} step={step} now={now} />;
  }
  if (after) {
    return (
      <div class="ag-shade-now done" role="status">
        <Icon name={after.startsWith("Not allowed") || after.startsWith("Not answered") || after.startsWith("Skipped") ? "x" : "check"} size={14} color="var(--muted)" />
        <span class="ag-shade-t" title={after}>{after}</span>
      </div>
    );
  }
  if (line && !quiet) {
    const crew = crewOn(mini(c)?.settings) ? crewLine(run) : undefined;
    if (crew) return <CrewStrip crew={crew} />;
    return (
      <div class="ag-shade-now" role="status" aria-label={`${line.text}, step ${Math.max(1, line.step)}`}>
        <span class="ag-shade-pulse" aria-hidden="true" />
        <span class="ag-shade-t" title={line.text}>{line.text}</span>
        <span class="ag-shade-time" aria-hidden="true">{elapsed(now - line.since)}</span>
        {line.step > 1 && <span class="ag-shade-time" aria-hidden="true">· step {line.step}</span>}
      </div>
    );
  }
  if (!line) return <EndStrip c={c} s={s} watched={watched} />;
  return null;
}

const mini = (c: Controller) => (c as Partial<Controller>).mini as { settings?: Record<string, unknown> } | undefined;

/** Up to this many of a question's choices are offered right on the line; more, and Answer leads to the card. */
export const LINE_CHOICES = 4;

/**
 * The agent asked you something: the question on the line, and when it is a short pick, its choices right there. A
 * choice is answered through the shell exactly as from the card in the thread (askBridge); a typed answer, several
 * questions or a hand-off are answered on the card.
 */
function AskLine({ c, line, step, now }: { c: Controller; line: { text: string; since: number; stepId: string }; step: ReturnType<typeof stepById>; now: number }) {
  const [state, setState] = useState<{ busy?: string; error?: string; done?: string }>({});
  const active = useRef(true);
  useLayoutEffect(() => () => { active.current = false; }, []);
  const ask = step?.ask;
  const choices = (ask?.choices ?? []).filter((x) => x && typeof x.id === "string" && typeof x.label === "string");
  const single = !(ask?.allowText === true && (ask.questions?.length ?? 0) > 0);
  const inline = !!step?.request && inShell() && single && choices.length > 0 && choices.length <= LINE_CHOICES;
  const pick = async (id: string) => {
    if (!active.current || !step?.request || state.busy || state.done) return;
    setState({ busy: id });
    const r = await answerQuestion(step.request, "answer", { choiceId: id });
    if (!active.current) return;
    if (r.ok) setState({ done: "Answered. The agent carries on…" });
    else {
      setState({ error: r.error });
      if (r.fallback) openRequests(c, step.request);
    }
  };
  return (
    <section class="ag-shade-now wait" role="status" aria-label={line.text}>
      <Icon name="info" size={14} color="var(--agent-ink)" />
      <span class="ag-shade-t" title={state.error ?? state.done ?? line.text}>{state.error ?? state.done ?? line.text}</span>
      <span class="ag-shade-time" aria-hidden="true">{elapsed(now - line.since)}</span>
      <span style={{ flex: 1 }} />
      {inline && !state.done && (
        <span class="ag-shade-choices">
          {choices.map((ch) => (
            <Button key={ch.id} size="sm" kind="ghost" disabled={!!state.busy} onClick={() => void pick(ch.id)}>{ch.label}</Button>
          ))}
        </span>
      )}
      <Button size="sm" kind={inline ? "ghost" : "primary"} onClick={() => showInThread(".ask-card")}>{inline ? "More" : "Answer"}</Button>
    </section>
  );
}

/** The crew out on a split: a dot per sub-agent in its own colour, the count in words, and a way to its card. */
function CrewStrip({ crew }: { crew: CrewLine }) {
  return (
    <div class="ag-shade-now ag-shade-crew" role="status" aria-label={crew.text}>
      <span class="ag-shade-dots" aria-hidden="true">
        {crew.dots.map((d) => <i key={d.index} class={d.phase} title={d.task} style={{ "--c": crewColor(d.index) }} />)}
      </span>
      <span class="ag-shade-t" title={crew.text}>{crew.text}</span>
      <span style={{ flex: 1 }} />
      <Button size="sm" kind="ghost" onClick={() => showInThread(".crew")}>Show</Button>
    </div>
  );
}

/**
 * Once the chat's latest run has ended. A run that failed, was stopped or was cut off says so and offers to send it
 * again, until you dismiss it or a new run starts; one that finished says how it went for a moment, only when you were
 * here to see it end.
 */
function EndStrip({ c, s, watched }: { c: Controller; s: UiState; watched: { current: string | undefined } }) {
  const runId = latestRunId(s.conv?.items);
  const run = runId ? s.runs[runId] : undefined;
  const end = endLine(run, s.foreignStop);
  const [fresh, setFresh] = useState<string | undefined>(undefined);
  const [dismissed, setDismissed] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!end || end.kind === "failed" || end.kind === "stopped" || watched.current !== end.runId) return;
    watched.current = undefined;
    setFresh(end.runId);
    const t = setTimeout(() => setFresh(undefined), AFTERWORD_MS);
    return () => clearTimeout(t);
  }, [end?.runId, end?.kind]);
  if (!end || dismissed === end.runId) return null;
  if (end.kind === "failed" || end.kind === "stopped") {
    return (
      <section class="ag-shade-now ended" role="status" aria-label={end.text}>
        <Icon name={end.kind === "stopped" ? "stop" : "warn"} size={14} color={end.kind === "stopped" ? "var(--muted)" : "var(--warn-ink)"} />
        <span class="ag-shade-t" title={end.text}>{end.text}</span>
        <span style={{ flex: 1 }} />
        {end.retry && (
          <Button size="sm" kind="primary" disabled={busy} onClick={async () => { setBusy(true); try { await c.retryRun(end.runId); } finally { setBusy(false); } }}>
            {busy ? "Sending…" : "Send again"}
          </Button>
        )}
        <Button size="sm" kind="ghost" label="Dismiss" onClick={() => setDismissed(end.runId)}><Icon name="x" size={12} /></Button>
      </section>
    );
  }
  if (fresh !== end.runId) return null;
  return (
    <div class={`ag-shade-now done${end.kind === "limit" ? " limit" : ""}`} role="status">
      <Icon name={end.kind === "limit" ? "info" : "check"} size={14} color="var(--muted)" />
      <span class="ag-shade-t" title={end.text}>{end.text}</span>
    </div>
  );
}

/** Research and Ensemble, while on, as chips beside what goes with the message; the × turns each off. */
export function ToolChips({ c, s }: { c: Controller; s: UiState }) {
  if (!s.research && !s.ensemble) return null;
  return (
    <>
      {s.research && <Chip icon="book" title="Research: read more sources, cite them, allow more steps" removeLabel="Turn Research off" onRemove={() => c.setResearch(false)}>Research</Chip>}
      {s.ensemble && <Chip icon="users" title="Double-check for your next message: two teams answer and the answers are compared" removeLabel="Turn Double-check off" onRemove={() => c.setEnsemble?.(false)}>Double-check</Chip>}
    </>
  );
}

/** Where the run works, under the box: the workspace and, for a chat in a worktree, its branch. Nothing when neither is known. */
export function ContextStrip({ s }: { s: UiState }) {
  const ws = s.workspaceName?.trim();
  const branch = s.conv?.worktree?.branch?.trim();
  if (!ws && !branch) return null;
  return (
    <div class="ag-shade-strip" title="Where the agent works">
      {ws && <span><Icon name="folder" size={12} />{ws}</span>}
      {branch && <span><Icon name="branch" size={12} />{branch}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- dictation

/** What the person's own words changed in what was just dictated: the box's text with it, and without it. */
export interface FixedDictation { made: Dictated; text: string; plain: string }

export interface Dictation {
  supported: boolean;
  listening: boolean;
  seconds: number;
  error?: string;
  /** Words said once listening stopped by itself (the person did not stop it), until they start again. */
  note?: string;
  /** Whether any words have been heard since it started: until then the line asks for some. */
  heard: boolean;
  /** Set once listening ended and the person's own words (dictationWords.ts) changed something. */
  fixed?: FixedDictation;
  start(): void;
  stop(): void;
  /** Stop and drop anything still to come (the message was sent: late words must not refill the box). */
  abort(): void;
  /**
   * The box's text changed by something other than dictation (typing, a pick, a paste): later words go after it, and the
   * phrase still being recognised, already on screen, is not added a second time. Ignores the text dictation itself wrote.
   */
  edited(value: string): void;
  /** Shows what was heard while `onText` held it back (it answered `false`), once the box can take it. */
  release(): void;
}

/**
 * Dictation into the box with the device's speech recognition. `base` is the box's text when it starts; every word
 * heard so far is shown after it through `onText`, and stop keeps them. Where the device has no speech recognition,
 * `supported` is false and nothing is offered. `onText` answers `false` to hold a result back (the box is mid-composition
 * of an input method); `release` shows it later. `words`: the names, snippets and style they taught Voice.
 */
export function useDictation(onText: (text: string) => unknown, ctor: RecognitionCtor | null = recognitionCtor(), target?: object, words?: DictationWords): Dictation & { begin(base: string): void } {
  const [listening, setListening] = useState(false);
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const [heard, setHeard] = useState(false);
  const [fixed, setFixed] = useState<FixedDictation | undefined>(undefined);
  /** Set when the person ends this session (Stop, Escape, the chord): then the device's end is no news. */
  const byPerson = useRef(false);
  const rec = useRef<Recognition | null>(null);
  /** The running session's way to take a person's edit and to show a held result; nothing when not listening. */
  const session = useRef<{ edited(value: string): void; release(): void } | null>(null);
  const live = useRef(onText);
  live.current = onText;
  useEffect(() => {
    if (!listening) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [listening]);
  // Capture belongs to one writable draft while its Stop control is offered. Invalidate the
  // recognizer before aborting: some devices deliver results or end long after the control goes.
  const drop = () => {
    const r = rec.current;
    rec.current = null;
    session.current = null;
    try { r?.abort(); } catch { /* not started */ }
  };
  useLayoutEffect(() => {
    setListening(false);
    setError(undefined);
    setNote(undefined);
    setFixed(undefined);
    return drop;
  }, [target, !!ctor]);
  const begin = (base: string) => {
    if (!ctor || rec.current) return;
    let r: Recognition;
    try { r = new ctor(); } catch { setError(dictationError("")); return; }
    r.lang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    let finals = "";
    let interim = "";
    let code = "";
    /** The text dictation last put in the box, and the part of it that is still a guess, so an edit can tell them apart. */
    let shown = base;
    let shownInterim = "";
    let held = false;
    let anyWords = false;
    words?.ready();
    const show = () => {
      // Only the display is tidied: `finals` and `interim` stay as heard, so marks never compound between updates.
      let full = tidyDictation(finals + interim, base, r.lang);
      let settled = tidyDictation(finals, base, r.lang);
      if (words && full.startsWith(settled)) { const own = words.live(settled, full.slice(settled.length)); settled = own.settled; full = own.settled + own.guess; }
      const text = joinDictation(base, full);
      if (live.current(text) === false) { held = true; return; }
      held = false;
      shown = text;
      // The part of the box that is still a guess, as the box now spells it (empty when tidying changed the words before it).
      shownInterim = full.startsWith(settled) ? full.slice(settled.length).trim() : "";
    };
    r.onresult = (e) => {
      if (rec.current !== r) return;
      interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (!res) continue;
        if (res.isFinal) finals += `${res[0].transcript} `; else interim += res[0].transcript;
      }
      if (!anyWords && (finals + interim).trim()) { anyWords = true; setHeard(true); }
      show();
    };
    session.current = {
      edited: (value) => {
        if (rec.current !== r || value === shown) return;
        // What is in the box now is the new start: the words heard so far are in it, except the guess still on screen.
        const at = shownInterim ? value.lastIndexOf(shownInterim) : -1;
        const head = at >= 0 ? value.slice(0, at) : value;
        const tail = at >= 0 ? value.slice(at + shownInterim.length) : "";
        base = head + (/\s$/.test(head) ? tail.replace(/^\s+/, "") : tail);
        finals = "";
        shown = value;
        shownInterim = "";
        if (held) show();
      },
      release: () => { if (rec.current === r && held) show(); },
    };
    /** All of it is settled: the writing style, and what the person can undo. */
    const finish = () => {
      const said = tidyDictation(finals, base, r.lang), made = words?.done(said, r.lang);
      if (!made || interim) return;
      const text = joinDictation(base, made.text);
      if (text === shown || live.current(text) !== false) setFixed({ made, text, plain: joinDictation(base, said) });
    };
    r.onerror = (e) => { if (e.error !== "aborted") code = e.error; };
    r.onend = () => {
      if (rec.current !== r) return;
      rec.current = null;
      setListening(false);
      finish();
      if (code && code !== "no-speech") setError(dictationError(code));
      else setNote(dictationEndNote(anyWords, byPerson.current));
    };
    rec.current = r;
    byPerson.current = false;
    setError(undefined);
    setNote(undefined);
    setHeard(false);
    setFixed(undefined);
    setStarted(Date.now());
    setNow(Date.now());
    setListening(true);
    try { r.start(); } catch { rec.current = null; setListening(false); setError(dictationError("")); }
  };
  const stop = () => { byPerson.current = true; try { rec.current?.stop(); } catch { /* not started */ } };
  const abort = () => { drop(); setListening(false); setNote(undefined); };
  const edited = (value: string) => session.current?.edited(value);
  const release = () => session.current?.release();
  return { supported: !!ctor, listening, seconds: listening ? Math.max(0, Math.floor((now - started) / 1000)) : 0, error, note, heard, fixed, begin, start: () => begin(""), stop, abort, edited, release };
}

/** The microphone in the box's toolbar (`onEscape` is where the focus goes when Escape stops it), and while it listens a moving line with the time in place of the toolbar's pickers. */
export function DictateButton({ d, onStart, onEscape }: { d: Dictation; onStart: () => void; onEscape?: () => void }) {
  if (!d.supported) return null;
  return d.listening ? (
    <button type="button" class="pick ag-shade-mic on" aria-pressed="true" aria-label="Stop dictation" title={shortcutTitle("Stop dictation", DICTATE_CHORD)} onClick={() => d.stop()}
      // A tap on the microphone leaves the focus here, not in the box: Escape stops listening from here too, and the words stay.
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); d.stop(); onEscape?.(); } }}>
      <Icon name="mic" size={14} />
    </button>
  ) : (
    <button type="button" class="pick ag-shade-mic" aria-pressed="false" aria-label="Dictate" title={shortcutTitle("Dictate: speak, and your words go into the box", DICTATE_CHORD)} onClick={onStart}>
      <Icon name="mic" size={14} />
    </button>
  );
}

/** How long without a word before the line says nothing has been heard yet. */
export const SILENT_MS = 8_000;

/** What the toolbar shows while dictation listens: the time, and until words arrive a line asking for some. */
export function Listening({ d }: { d: Dictation }) {
  const m = Math.floor(d.seconds / 60);
  const sec = String(d.seconds % 60).padStart(2, "0");
  const say = d.heard ? undefined : d.seconds * 1000 >= SILENT_MS ? "Nothing heard yet" : "Say something";
  return (
    <span class="ag-shade-listen" role="status" aria-label={`Listening, ${m}:${sec}`}>
      <span class={d.heard ? "ag-shade-wave" : "ag-shade-wave ag-shade-quiet"} aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i style={{ animationDelay: `${(i % 6) * 90}ms` }} />)}</span>
      {say && <span class="ag-shade-say">{say}</span>}
      <span class="ag-shade-time">{m}:{sec}</span>
    </span>
  );
}
