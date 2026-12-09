// Labs: Shades (app setting `labsShades`, off by default; Settings › Labs). The message box's states, after a design
// post ("50 shades of composer"): a live line over the box while a run goes, the request the run waits on docked there
// (answered in the shell's review, as from the card in the thread), what came of it for a moment after, dictation where
// the device offers speech recognition, Research and Ensemble as removable chips, and where the run works under the box.
// The pure part is shades.ts. Nothing here lets the agent do more: a request is reviewed exactly as before.
import { Button, Chip, Icon } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { RiskPill } from "./AskCard";
import { reviewRequest } from "./askBridge";
import type { Controller, UiState } from "./controller";
import { afterword, dictationError, elapsed, nowLine, recognitionCtor, shadesOn, stepById, withDictation, type Recognition, type RecognitionCtor } from "./shades";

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
  el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  el?.focus?.();
}

/** How long what came of a request stays on the line. */
export const AFTERWORD_MS = 6000;

/** The live line over the box: what the run is doing and for how long, or what it waits on from you. */
/** `quiet`: Porthole is on and its card says what the run is doing, so the plain working line is left to it; a request
 *  waiting for you and what came of it still dock here. */
export function NowStrip({ c, s, quiet = false }: { c: Controller; s: UiState; quiet?: boolean }) {
  const runId = s.session.running ? s.session.runId : undefined;
  const run = runId ? s.runs[runId] : undefined;
  const line = nowLine(run);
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
      <section class="ag-shade-now wait" aria-label={`Waiting for you: ${line.text}`}>
        <Icon name="hand" size={13} color="var(--warn-ink)" />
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
    return (
      <section class="ag-shade-now wait" aria-label={line.text}>
        <Icon name="info" size={13} color="var(--agent-ink)" />
        <span class="ag-shade-t" title={line.text}>{line.text}</span>
        <span class="ag-shade-time" aria-hidden="true">{elapsed(now - line.since)}</span>
        <span style={{ flex: 1 }} />
        <Button size="sm" kind="primary" onClick={() => showInThread(".ask-card")}>Answer</Button>
      </section>
    );
  }
  if (after) {
    return (
      <div class="ag-shade-now done" role="status">
        <Icon name={after.startsWith("Denied") || after.startsWith("Not answered") || after.startsWith("Skipped") ? "x" : "check"} size={13} color="var(--muted)" />
        <span class="ag-shade-t" title={after}>{after}</span>
      </div>
    );
  }
  if (line && !quiet) {
    return (
      <div class="ag-shade-now" role="status" aria-label={`${line.text}, step ${Math.max(1, line.step)}`}>
        <span class="ag-shade-pulse" aria-hidden="true" />
        <span class="ag-shade-t" title={line.text}>{line.text}</span>
        <span class="ag-shade-time" aria-hidden="true">{elapsed(now - line.since)}</span>
        {line.step > 1 && <span class="ag-shade-time" aria-hidden="true">· step {line.step}</span>}
      </div>
    );
  }
  return null;
}

/** Research and Ensemble, while on, as chips beside what goes with the message; the × turns each off. */
export function ToolChips({ c, s }: { c: Controller; s: UiState }) {
  if (!s.research && !s.ensemble) return null;
  return (
    <>
      {s.research && <Chip icon="book" title="Research: read more sources, cite them, allow more steps" removeLabel="Turn Research off" onRemove={() => c.setResearch(false)}>Research</Chip>}
      {s.ensemble && <Chip icon="users" title="Ensemble (2×2 verify) for your next message" removeLabel="Turn Ensemble off" onRemove={() => c.setEnsemble?.(false)}>Ensemble</Chip>}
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

export interface Dictation {
  supported: boolean;
  listening: boolean;
  seconds: number;
  error?: string;
  start(): void;
  stop(): void;
  /** Stop and drop anything still to come (the message was sent: late words must not refill the box). */
  abort(): void;
}

/**
 * Dictation into the box with the device's speech recognition. `base` is the box's text when it starts; every word
 * heard so far is shown after it through `onText`, and stop keeps them. Where the device has no speech recognition,
 * `supported` is false and nothing is offered.
 */
export function useDictation(onText: (text: string) => void, ctor: RecognitionCtor | null = recognitionCtor()): Dictation & { begin(base: string): void } {
  const [listening, setListening] = useState(false);
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | undefined>(undefined);
  const rec = useRef<Recognition | null>(null);
  const live = useRef(onText);
  live.current = onText;
  useEffect(() => {
    if (!listening) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [listening]);
  useEffect(() => () => { try { rec.current?.abort(); } catch { /* not started */ } }, []);
  const begin = (base: string) => {
    if (!ctor || rec.current) return;
    let r: Recognition;
    try { r = new ctor(); } catch { setError(dictationError("")); return; }
    r.lang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    let finals = "";
    let code = "";
    r.onresult = (e) => {
      if (rec.current !== r) return;
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (!res) continue;
        if (res.isFinal) finals += `${res[0].transcript} `; else interim += res[0].transcript;
      }
      live.current(withDictation(base, finals + interim));
    };
    r.onerror = (e) => { if (e.error !== "aborted") code = e.error; };
    r.onend = () => {
      if (rec.current === r) rec.current = null;
      setListening(false);
      if (code && code !== "no-speech") setError(dictationError(code));
    };
    rec.current = r;
    setError(undefined);
    setStarted(Date.now());
    setNow(Date.now());
    setListening(true);
    try { r.start(); } catch { rec.current = null; setListening(false); setError(dictationError("")); }
  };
  const stop = () => { try { rec.current?.stop(); } catch { /* not started */ } };
  const abort = () => {
    const r = rec.current;
    rec.current = null;
    setListening(false);
    try { r?.abort(); } catch { /* not started */ }
  };
  return { supported: !!ctor, listening, seconds: listening ? Math.max(0, Math.floor((now - started) / 1000)) : 0, error, begin, start: () => begin(""), stop, abort };
}

/** The microphone in the box's toolbar, and while it listens a moving line with the time in place of the toolbar's pickers. */
export function DictateButton({ d, onStart }: { d: Dictation; onStart: () => void }) {
  if (!d.supported) return null;
  return d.listening ? (
    <button type="button" class="pick ag-shade-mic on" aria-pressed="true" aria-label="Stop dictation" title="Stop dictation" onClick={() => d.stop()}>
      <Icon name="mic" size={13} />
    </button>
  ) : (
    <button type="button" class="pick ag-shade-mic" aria-pressed="false" aria-label="Dictate" title="Dictate: speak, and your words go into the box" onClick={onStart}>
      <Icon name="mic" size={13} />
    </button>
  );
}

/** What the toolbar shows while dictation listens. */
export function Listening({ d }: { d: Dictation }) {
  const m = Math.floor(d.seconds / 60);
  const sec = String(d.seconds % 60).padStart(2, "0");
  return (
    <span class="ag-shade-listen" role="status" aria-label={`Listening, ${m}:${sec}`}>
      <span class="ag-shade-wave" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i style={{ animationDelay: `${(i % 6) * 90}ms` }} />)}</span>
      <span class="ag-shade-time">{m}:{sec}</span>
    </span>
  );
}
