// Pausing all routines (../pauseAll.ts): one press in the header's More menu pauses them at once, and the line on top of the list
// says so, with the way back beside it and a day to end on for who wants one. The line stands above the list and the week alike.
import { Button, DateField, Dialog, Icon, LinkButton, Radio } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type PausedNow, deviceTzOffset, deviceZone, runsFrom } from "../core";
import { PAUSE_KEY, type PauseId, isPaused, missedBy, pauseChoices, pausedLine, readPause, untilWords, waitsToo } from "../pauseAll";
import { type Clock, SKIP_MAX_DAYS, dateUntil, dayField, nextRunOf } from "../skip";
import { type RoutineRow, api, explain } from "./api";
import { focusFell, useFocusBack } from "./focus";

const clockNow = (): Clock => { const zone = deviceZone(); return { ...(zone ? { zone } : {}), tz: deviceTzOffset() }; };

// ---------------------------------------------------------------- whether they are paused, for every sheet of this view

let known: PausedNow | null = null;
const told = new Set<() => void>();
const tell = (p: PausedNow | null) => {
  if (p?.since === known?.since && p?.until === known?.until) return;
  known = p;
  for (const f of [...told]) f();
};
const still = (): PausedNow | null => (known && (known.until === undefined || known.until > Date.now()) ? known : null);

/** Are all routines paused, as this view last read it? A pause until a day is over here when that moment comes. */
export function usePaused(): PausedNow | null {
  const [, draw] = useState(0);
  useEffect(() => { const f = () => draw((n) => n + 1); told.add(f); return () => { told.delete(f); }; }, []);
  return still();
}

/** What is kept now, read afresh: `kv.get` may answer from a moment ago. */
async function readNow(): Promise<PausedNow | null> {
  const kept = mini.kv.getPrefix ? (await mini.kv.getPrefix<unknown>(PAUSE_KEY, 2)).find((e) => e.key === PAUSE_KEY)?.value : await mini.kv.get<unknown>(PAUSE_KEY);
  const p = readPause(kept);
  return isPaused(p, Date.now()) ? { since: p.from, ...(p.until !== undefined ? { until: p.until } : {}) } : null;
}

export interface PauseAllApi {
  paused: PausedNow | null;
  busy: boolean;
  /** Pause them now, until they are turned back on or until this time. */
  pause: (until?: number) => Promise<boolean>;
  turnOn: () => Promise<boolean>;
}

/** The pause as the Routines tab has it. `rows`: read again whenever they are. */
export function usePauseAll(rows: readonly RoutineRow[] | null, refresh: () => Promise<void>): PauseAllApi {
  const paused = usePaused();
  const [busy, setBusy] = useState(false);
  const going = useRef(false), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; tell(null); }; }, []);
  useEffect(() => {
    let mine = true;
    Promise.resolve().then(readNow).then((p) => { if (mine && !going.current) tell(p); }, () => undefined);
    return () => { mine = false; };
  }, [rows]);
  // It ends by itself while the list is open: the line goes, and the rows say when they run next as they did before.
  useEffect(() => {
    if (paused?.until === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const left = (paused.until as number) - Date.now();
      if (left <= 0) { tell(null); void refresh(); return; }
      timer = setTimeout(wait, Math.min(left + 50, 3_600_000)); // looked at again each hour: a clock can be changed, and a computer sleeps
    };
    wait();
    return () => clearTimeout(timer);
  }, [paused?.until]);
  // The line takes its buttons with it: the keyboard goes on from the list it was about.
  const was = useRef(false);
  useLayoutEffect(() => {
    if (was.current && !paused && focusFell()) document.querySelector<HTMLElement>(".rc-tab :is(.rc-row-open, button)")?.focus({ preventScroll: true });
    was.current = !!paused;
  }, [paused]);
  const change = async (work: () => Promise<PausedNow | null>): Promise<boolean> => {
    if (going.current) return false;
    going.current = true;
    setBusy(true);
    try { tell(await work()); await refresh(); return true; }
    catch (e) { mini.ui.toastError(explain(e)); return false; }
    finally { going.current = false; if (live.current) setBusy(false); }
  };
  return {
    paused, busy,
    pause: (until) => change(async () => (await api.pauseAll(until)).paused),
    turnOn: () => change(async () => { await api.turnAllOn(); return null; }),
  };
}

// ---------------------------------------------------------------- the line, and the day it ends

/** "All routines are paused until Monday 4 January", with Turn back on. */
export function PausedLine({ p, rows }: { p: PauseAllApi; rows: readonly RoutineRow[] }) {
  const [choosing, setChoosing] = useState(false);
  const { paused } = p;
  if (!paused) return null;
  const turnOn = async () => {
    if (await p.turnOn()) mini.ui.toast("Routines are back on. What they missed is not run");
  };
  return (
    <section class="rc-paused" aria-label="All routines are paused">
      <span class="rc-paused-icon"><Icon name="pause" size={14} /></span>
      <div class="rc-paused-say"><span class="rc-paused-line" role="status">{pausedLine(paused, clockNow(), Date.now())}</span><span class="rc-sub">Run now still works. New routines wait too.</span></div>
      <div class="rc-paused-acts">
        <LinkButton onClick={() => setChoosing(true)} disabled={p.busy}>{paused.until === undefined ? "Set an end day…" : "Change the day…"}</LinkButton>
        <Button size="sm" icon="play" onClick={() => void turnOn()} disabled={p.busy}>Turn back on</Button>
      </div>
      {choosing && <PauseUntil paused={paused} rows={rows} pause={p.pause} onClose={() => setChoosing(false)} />}
    </section>
  );
}

const LABEL: Record<Exclude<PauseId, "date" | "back">, string> = { tomorrow: "Until tomorrow", monday: "Until next Monday" };

/** When the pause ends: when the person says so, tomorrow, next Monday or a day of their own. */
function PauseUntil({ paused, rows, pause, onClose }: { paused: PausedNow; rows: readonly RoutineRow[]; pause: PauseAllApi["pause"]; onClose: () => void }) {
  const clock = useMemo(clockNow, []);
  const [now] = useState(() => Date.now());
  const choices = useMemo(() => pauseChoices(clock, now), []);
  const [picked, setPicked] = useState<PauseId>(() => (paused.until === undefined ? choices[0]?.id ?? "date" : choices.find((c) => c.until === paused.until)?.id ?? "date"));
  const [day, setDay] = useState(() => dayField(clock, now, paused.until === undefined ? 7 : Math.max(1, Math.round((paused.until - now) / 86_400_000))));
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const chosen = dateUntil(clock, now, day);
  const until = picked === "back" ? undefined : picked === "date" ? (typeof chosen === "number" ? chosen : null) : choices.find((c) => c.id === picked)?.until ?? null;
  const missed = until === null ? [] : missedBy(rows, until, (r) => nextRunOf({ ...r, held: undefined } as RoutineRow, now));
  const save = async () => {
    if (busy || until === null) return;
    setBusy(true);
    if (await pause(until)) onClose(); else setBusy(false);
  };
  return (
    <Dialog title="Pause all routines" width={420} onClose={() => { if (!busy) onClose(); }} sub="They run again by themselves from the start of the day you choose. What they miss until then is not run."
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" onClick={() => void save()} disabled={busy || until === null}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div class="rc-skip" role="radiogroup" aria-label="Pause all routines">
        {choices.map((c) => <Radio key={c.id} name="pause-all" checked={picked === c.id} onChange={() => setPicked(c.id)} label={LABEL[c.id]} sub={c.id === "monday" ? untilWords(c.until, clock, now) : undefined} />)}
        <Radio name="pause-all" checked={picked === "date"} onChange={() => setPicked("date")} label="Until a day I choose" />
        {picked === "date" && <div class="rc-skip-day"><DateField ariaLabel="Run again from" value={day} onInput={setDay} min={dayField(clock, now, 1)} max={dayField(clock, now, SKIP_MAX_DAYS)} error={typeof chosen === "string" ? chosen : undefined} /></div>}
        <Radio name="pause-all" checked={picked === "back"} onChange={() => setPicked("back")} label="Until I turn them back on" />
      </div>
      {missed.length > 0 && <div class="rc-sub" role="status">{missedWords(missed.map((r) => r.label), until === undefined)}</div>}
    </Dialog>
  );
}

/** A one-time routine has no other day: said before it is missed. */
export const missedWords = (labels: readonly string[], open: boolean): string => {
  const names = labels.length > 3 ? `${labels.length} routines` : labels.map((l) => `“${l}”`).join(labels.length === 2 ? " and " : ", "), one = labels.length === 1;
  return `${names} ${one ? "runs" : "run"} one time only, ${open ? `and will not run if ${one ? "its day comes" : "their days come"} during the pause` : `before then, so ${one ? "it" : "they"} will not run`}.`;
};

/** In the sheet of a routine that is made or changed while all are paused. */
export function PausedNote({ who }: { /** "what you turn on here starts", in place of this one. */ who?: string }) {
  const paused = usePaused();
  return paused ? <div class="rc-sub" role="note">{waitsToo(paused, clockNow(), Date.now(), who)}</div> : null;
}
/** Where to look for a new routine's first run from: past the pause. */
export const startsFrom = (): number => { const p = still(); return runsFrom(p ? { held: p } : {}, Date.now()); };
/** The same for a toast after it was saved, or "". */
export const pausedToast = (): string => { const p = still(); return p ? `Routine saved. ${waitsToo(p, clockNow(), Date.now()).replace(/\.$/, "")}` : ""; };
