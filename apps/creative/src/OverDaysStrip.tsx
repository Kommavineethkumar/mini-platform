// Sessions over days (Labs, overDays.ts): the strip above a session's board that runs it over a day, three days or a
// week. It says which part of the session is on and until when (in your own time), draws a day arc with everyone who has
// been here riding it at their hour of the day, lets you leave a note for whoever comes next, and, coming back, says who
// came by and what opened while you were away. Its plan and visits live in a room of their own (`daysRoomOf`).
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, IconButton, motionLevel, peerHue, peerInitials, type CollabPeerLike } from "@mini/kit";
import { mini } from "@mini/sdk";
import { hashOf } from "./lightUp";
import type { Person } from "./model";
import {
  arcAt, backText, daysRoomOf, deviceOffset, faceText, facesOn, headText, LENGTHS, movedOn, newPlan, nextOf, nextText, nextTurn, NOTE_MAX,
  notesFor, agoText, openText, OVER_DAYS_LABEL, overDaysLab, PART_HINT, PART_NAME, partAt, PLAN_ID, planOf, progressOf, validDays,
  visitId, VISIT_EVERY_MS, visitNow, visitsOf, whenText, withNote, rememberedPlan, rememberPlan, sameGate, upcomingText, voteGate,
  type DaysEntry, type DaysItem, type Face, type Plan, type Visit, type VoteGate,
} from "./overDays";
import { explain, useRoom } from "./rooms";
import "./overDays.css";
import { onDevice } from "./kept";

/** Creative's `labsOverDays` setting, followed live. */
export function useOverDaysLab(): boolean {
  const [on, setOn] = useState(() => { try { return overDaysLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(overDaysLab(s))); } catch { return undefined; } }, []);
  return on;
}

// The More menu opens the plan's dialog from outside the strip.
const askers = new Set<() => void>();
/** Open the "Run over days" dialog of the session on screen. */
export function openOverDays(): void { for (const f of askers) f(); }

/** How long the line for someone coming back stays before it folds away on its own. */
const BACK_MS = 20_000;
/** How long the note's flight to the next person takes (CSS: .days-plane). */
const PLANE_MS = 1100;
const FOLD_KEY = "creative.overDays.folded";
const readFolded = (): boolean => { try { return onDevice.getItem(FOLD_KEY) === "1"; } catch { return false; } };

export interface SessionOverDaysProps {
  session: string;
  me: Person;
  /** Everyone here, for their colours and to mark who is here now. */
  peers: readonly CollabPeerLike[];
  /** Whoever runs the session sets the plan and moves it on. */
  canRun: boolean;
  readonly?: boolean;
  /** Told how the plan holds the votes (voteGate), and null when it holds nothing or the lab is off. */
  onGate?: (gate: VoteGate | null) => void;
}

/** The strip and its dialog, when the lab is on. */
export function SessionOverDays(props: SessionOverDaysProps) {
  const on = useOverDaysLab();
  const { onGate } = props;
  useEffect(() => { if (!on) onGate?.(null); }, [on, onGate]);
  return on ? <DaysOn {...props} /> : null;
}

const vars = (o: Record<string, string | number>) => o as unknown as JSX.CSSProperties;
const MAX_WAIT = 2 ** 31 - 1;

function DaysOn({ session, me: sessionMe, peers, canRun, readonly = false, onGate }: SessionOverDaysProps) {
  const { room, error } = useRoom<DaysItem>(daysRoomOf(session), validDays);
  const [entries, setEntries] = useState<DaysEntry[]>([]);
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!room) { setEntries([]); setLive(false); return; }
    const read = () => setEntries(room.entries().map((e) => ({ id: e.id, value: e.value })));
    const status = () => setLive(room.status === "live");
    read(); status();
    const offs = [room.subscribe("change", read), room.subscribe("status", status)];
    return () => { for (const off of offs) off(); };
  }, [room]);
  const me: Person = room?.scope.self ?? sessionMe;
  const canWrite = !readonly && !!room && !room.readOnly;
  const plan = useMemo(() => planOf(entries), [entries]);
  const visits = useMemo(() => visitsOf(entries), [entries]);
  const mine = useMemo(() => visits.find((v) => v.by.id === me.id) ?? null, [visits, me.id]);
  const mineRef = useRef<Visit | null>(mine);
  mineRef.current = mine;

  // The clock: a tick each minute moves the faces along the arc, and a wake at the next part's turn opens it on time.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const turn = nextTurn(plan, now);

  // The votes, held by the plan: told to the session only when what it holds changes, and let go when the strip goes.
  const told = useRef<VoteGate | null>(null);
  const gate = voteGate(plan, now);
  useEffect(() => {
    if (!onGate || sameGate(told.current, gate)) return;
    told.current = gate;
    onGate(gate);
  });
  useEffect(() => () => { told.current = null; onGate?.(null); }, [onGate]);
  // The list of sessions says what comes next for this one, from what this device last saw.
  useEffect(() => { if (live) rememberPlan(session, plan); }, [live, session, plan]);
  useEffect(() => {
    if (turn === null) return;
    const t = setTimeout(() => setNow(Date.now()), Math.min(MAX_WAIT, Math.max(0, turn - Date.now()) + 50));
    return () => clearTimeout(t);
  }, [turn]);

  const [said, setSaid] = useState("");
  const say = useCallback((text: string) => { setSaid(""); setTimeout(() => setSaid(text), 0); }, []);
  const [problem, setProblem] = useState<string | null>(null);

  // ---------------------------------------------------------------- my visit
  // When I was last here, read once before my visit is written again: it is what the line for coming back is about.
  const since = useRef<number | null | undefined>(undefined);
  const lastWrite = useRef(0);
  const writeVisit = useCallback((next: Visit) => {
    if (!room) return Promise.resolve();
    lastWrite.current = Date.now();
    return room.update(visitId(next.by.id), next).then(() => setProblem(null), (e) => setProblem(explain(e)));
  }, [room]);
  const hasPlan = plan !== null;
  useEffect(() => {
    if (!live || !hasPlan || !canWrite) return;
    if (since.current === undefined) since.current = mineRef.current?.at ?? null;
    const stamp = () => { void writeVisit(visitNow(mineRef.current, me, Date.now(), deviceOffset())); };
    if (Date.now() - lastWrite.current > VISIT_EVERY_MS) stamp();
    const t = setInterval(() => { if (document.visibilityState === "visible") stamp(); }, VISIT_EVERY_MS);
    const back = () => { if (document.visibilityState === "visible" && Date.now() - lastWrite.current > VISIT_EVERY_MS) stamp(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); };
    // Only whether there is a plan matters here: a part moving on is not a visit.
  }, [live, hasPlan, canWrite, me.id, me.name, writeVisit]);

  // ---------------------------------------------------------------- coming back, and parts opening while here
  const [back, setBack] = useState<string | null>(null);
  const backDone = useRef(false);
  useEffect(() => {
    if (backDone.current || !plan || since.current === undefined) return;
    backDone.current = true;
    if (since.current === null) return;
    const text = backText(plan, visits, me.id, since.current, Date.now());
    if (!text) return;
    setBack(text);
    say(text);
  }, [plan, visits, me.id, say, live]);
  useEffect(() => {
    if (!back) return;
    const t = setTimeout(() => setBack(null), BACK_MS);
    return () => clearTimeout(t);
  }, [back]);

  const at = plan ? partAt(plan, now) : null;
  const step = at ? (at.done ? at.index + 1 : at.index) : -1;
  const heard = useRef<{ plan: Plan | null; step: number } | null>(null);
  const [opened, setOpened] = useState<number | null>(null);
  useEffect(() => {
    const before = heard.current;
    heard.current = { plan, step };
    // The first read is what was already so; a plan that starts or stops is told by whoever did it.
    if (!before?.plan || !plan || before.step === step) return;
    say(openText(plan, Date.now()));
    if (motionLevel() === "full") setOpened(step);
  }, [plan, step, say]);
  useEffect(() => {
    if (opened === null) return;
    const t = setTimeout(() => setOpened(null), 1400);
    return () => clearTimeout(t);
  }, [opened]);

  // ---------------------------------------------------------------- the plan's dialog
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const f = () => { if (canRun) setAsking(true); };
    askers.add(f);
    return () => { askers.delete(f); };
  }, [canRun]);
  const setPlan = useCallback((next: Plan | null) => {
    if (!room) return;
    const done = next ? room.update(PLAN_ID, next) : room.remove(PLAN_ID);
    done.then(() => setProblem(null), (e) => setProblem(explain(e)));
  }, [room]);
  const start = (days: number) => {
    const p = newPlan(days, me, Date.now());
    setPlan(p);
    setAsking(false);
    say(`This session now runs ${LENGTHS.find((l) => l.days === days)?.label.toLowerCase() ?? "over days"}. ${openText(p, Date.now())}`);
  };
  const moveOn = () => { if (plan) setPlan(movedOn(plan, me, Date.now())); setAsking(false); };
  const stop = () => { setPlan(null); setAsking(false); say("This session no longer runs over days."); };

  // ---------------------------------------------------------------- the note for whoever comes next
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState("");
  const [plane, setPlane] = useState<{ key: number; x: number; y: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (writing) field.current?.focus(); }, [writing]);

  const here = useMemo(() => new Set(peers.map((p) => p.id)), [peers]);
  const hues = useMemo(() => new Map(peers.map((p) => [p.id, p.hue] as const)), [peers]);
  const faces = useMemo(() => facesOn(visits, here, me.id, now), [visits, here, me.id, now]);
  const offs = useMemo(() => new Map(visits.map((v) => [v.by.id, v.off] as const)), [visits]);
  const next = useMemo(() => nextOf(visits, here, me.id, now), [visits, here, me.id, now]);
  const notes = useMemo(() => (plan ? notesFor(visits, me.id, plan) : []), [visits, me.id, plan]);

  const sendNote = (e: Event) => {
    e.preventDefault();
    const text = draft.trim();
    void writeVisit(withNote(mineRef.current, me, text, Date.now(), deviceOffset()));
    setWriting(false);
    setDraft("");
    if (!text) { say("Your note is taken away."); return; }
    say(nextText(next, true));
    // The note flies to whoever is likely next on the arc (not under reduced motion).
    const target = next ? faces.find((f) => f.name === next.name && !f.me) : undefined;
    if (target && motionLevel() === "full") {
      const p = arcAt(target.hour);
      setPlane({ key: Date.now(), x: p.x, y: p.y });
      setTimeout(() => setPlane(null), PLANE_MS);
    }
  };

  const [folded, setFolded] = useState(readFolded);
  const fold = (to: boolean) => { setFolded(to); try { onDevice.setItem(FOLD_KEY, to ? "1" : "0"); } catch { /* no storage */ } };

  if (!plan || !at) {
    return (
      <>
        {asking && <PlanDialog plan={null} now={Date.now()} onStart={start} onMoveOn={moveOn} onStop={stop} onClose={() => setAsking(false)} />}
        {asking && (problem || error) && <p class="days-problem" role="alert">{problem ?? error}</p>}
        <span class="sr-only" role="status">{said}</span>
      </>
    );
  }

  const progress = progressOf(plan, now);
  const done = at.done;
  const myNote = mine?.note?.text ?? "";
  return (
    <section class={`days${folded ? " folded" : ""}${done ? " done" : ""}`} aria-label={OVER_DAYS_LABEL}>
      <div class="days-head">
        <span class="days-icon" aria-hidden="true"><Icon name="sunmoon" size={14} /></span>
        <p class="days-lead">
          <strong>{done ? headText(plan, now) : PART_NAME[at.part.k]}</strong>
          {!done && <span class="muted"> · until {whenText(at.part.ends, now)}</span>}
        </p>
        {!done && !folded && <span class="days-hint muted">{PART_HINT[at.part.k]}</span>}
        <span class="grow" />
        {canRun && !done && !folded && <Button size="sm" kind="ghost" onClick={() => setAsking(true)}>Change</Button>}
        <IconButton icon={folded ? "down" : "up"} label={folded ? "Show the days" : "Fold the days away"} onClick={() => fold(!folded)} />
      </div>

      {/* The four parts as one line: each part as long as its time, filled as far as the session has gone. */}
      <ol class="days-path" aria-label={`Part ${Math.min(step + 1, plan.parts.length)} of ${plan.parts.length}`}>
        {plan.parts.map((p, i) => {
          const from = progress.marks[i] ?? 0;
          const to = i + 1 < plan.parts.length ? (progress.marks[i + 1] ?? 1) : 1;
          const fill = Math.min(1, Math.max(0, (progress.done - from) / Math.max(1e-6, to - from)));
          const state = i < step ? "past" : i === step ? "now" : "later";
          return (
            <li key={p.k} class={`days-part ${state}${opened === i ? " opened" : ""}`} style={vars({ "--w": (to - from).toFixed(4), "--fill": fill.toFixed(4) })}
              aria-current={state === "now" ? "step" : undefined}>
              <span class="days-bar" aria-hidden="true"><span class="days-fill" /></span>
              <span class="days-name">{PART_NAME[p.k]}</span>
            </li>
          );
        })}
      </ol>

      {back && !folded && (
        <p class="days-back" role="note">
          <span>{back}</span>
          <IconButton icon="x" label="Close" onClick={() => setBack(null)} />
        </p>
      )}

      {!folded && (
        <div class="days-world">
          <DayArc faces={faces} offs={offs} hues={hues} now={now} plane={plane} />
          <div class="days-side">
            <p class="days-next">{nextText(next, myNote !== "")}</p>
            {notes.map((n) => (
              <p key={n.id} class="days-note" data-peer-hue={hues.get(n.id) ?? peerHue(hashOf(n.name))}>
                <span class="days-note-face" aria-hidden="true">{peerInitials(n.name)}</span>
                <span class="days-note-text">“{n.text}”</span>
                <span class="muted days-note-by">{n.name}, {agoText(now - n.at)}</span>
              </p>
            ))}
            {canWrite && (writing ? (
              <form class="days-write" onSubmit={sendNote}>
                <input ref={field} class="inp" maxLength={NOTE_MAX} value={draft} aria-label="A note for whoever comes next"
                  placeholder="Where you got to, what to look at next"
                  onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value)}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setWriting(false); } }} />
                <Button size="sm" kind="primary" type="submit" icon="send">{draft.trim() || !myNote ? "Leave it" : "Take it away"}</Button>
              </form>
            ) : (
              <Button size="sm" icon="note" onClick={() => { setDraft(myNote); setWriting(true); }}>
                {myNote ? "Change your note" : "Leave a note for whoever's next"}
              </Button>
            ))}
          </div>
        </div>
      )}
      {problem && <p class="days-problem" role="alert">{problem}</p>}
      {asking && <PlanDialog plan={plan} now={now} onStart={start} onMoveOn={moveOn} onStop={stop} onClose={() => setAsking(false)} />}
      <span class="sr-only" role="status">{said}</span>
    </section>
  );
}

/** The day arc: a curve like the sun's path, with noon at the top and midnight under the line at both ends. Each person
 *  who has been here sits at their hour of the day now, and glides along it as the hours pass. */
function DayArc({ faces, offs, hues, now, plane }: {
  faces: readonly Face[]; offs: ReadonlyMap<string, number>; hues: ReadonlyMap<string, number>; now: number;
  plane: { key: number; x: number; y: number } | null;
}) {
  // The path the faces ride, drawn in a 240 by 60 box: y = -cos, scaled into the box with room for the faces.
  const path = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 48; i++) {
      const { x, y } = arcAt((i / 48) * 24);
      pts.push(`${(x * 240).toFixed(1)},${(30 - y * 22).toFixed(1)}`);
    }
    return `M${pts.join(" L")}`;
  }, []);
  const awakeCount = faces.filter((f) => f.awake).length;
  return (
    <div class="days-arc" role="img" aria-label={`${faces.length} ${faces.length === 1 ? "person has" : "people have"} been here, ${awakeCount} likely awake now`}>
      <svg class="days-sky" viewBox="0 0 240 60" preserveAspectRatio="none" aria-hidden="true">
        <line class="days-horizon" x1="0" x2="240" y1="30" y2="30" />
        <path class="days-curve" d={path} />
      </svg>
      <span class="days-sun" aria-hidden="true"><Icon name="sun" size={12} /></span>
      {faces.map((f, i) => {
        const p = arcAt(f.hour);
        // A face that crosses midnight comes in again from the left rather than sliding back across the day.
        const day = Math.floor((now / 60_000 + (offs.get(f.id) ?? 0)) / 1440);
        return (
          <span key={`${f.id}:${day}`} class={`days-face${f.awake ? "" : " asleep"}${f.here ? " here" : ""}${f.me ? " me" : ""}`}
            data-peer-hue={hues.get(f.id) ?? peerHue(hashOf(f.name))} title={faceText(f, offs.get(f.id), now)}
            style={vars({ "--x": p.x.toFixed(4), "--y": p.y.toFixed(4), "--i": i })}>
            {f.me ? "You" : peerInitials(f.name)}
            {!f.awake && <span class="days-zz" aria-hidden="true"><Icon name="moon" size={9} /></span>}
          </span>
        );
      })}
      {plane && <span key={plane.key} class="days-plane" aria-hidden="true" style={vars({ "--x": plane.x.toFixed(4), "--y": plane.y.toFixed(4) })}><Icon name="send" size={12} /></span>}
    </div>
  );
}

/** The plan's dialog: how long to run over, with the times each part would end; or, once it runs, move on or stop. */
function PlanDialog({ plan, now, onStart, onMoveOn, onStop, onClose }: {
  plan: Plan | null; now: number; onStart: (days: number) => void; onMoveOn: () => void; onStop: () => void; onClose: () => void;
}) {
  const [days, setDays] = useState<number>(LENGTHS[1].days);
  const shown = plan ?? newPlan(days, { id: "", name: "" }, now);
  const at = partAt(shown, now);
  const nextPart = plan && !at.done ? (plan.parts[at.index + 1] ?? null) : null;
  return (
    <Dialog title={plan ? "This session runs over days" : "Run this session over days"} width={440} onClose={onClose}
      sub={plan ? "Everyone sees these times in their own time." : "For people in different time zones. The session moves through four parts on its own, and everyone sees the times in their own time."}
      footer={plan ? (
        <>
          <Button kind="ghost" onClick={onStop}>Stop running over days</Button>
          <span class="grow" />
          {nextPart ? <Button kind="primary" onClick={onMoveOn}>{`Start ${PART_NAME[nextPart.k].toLowerCase()} now`}</Button>
            : !at.done && <Button kind="primary" onClick={onMoveOn}>Wrap up now</Button>}
        </>
      ) : (
        <>
          <span class="grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={() => onStart(days)}>Start</Button>
        </>
      )}>
      {!plan && (
        <fieldset class="days-lengths">
          <legend class="sr-only">How long</legend>
          {LENGTHS.map((l) => (
            <button key={l.days} type="button" aria-pressed={days === l.days} class={`days-length${days === l.days ? " on" : ""}`} onClick={() => setDays(l.days)}>{l.label}</button>
          ))}
        </fieldset>
      )}
      <ol class="days-plan">
        {shown.parts.map((p, i) => (
          <li key={p.k} class={plan && i === at.index && !at.done ? "now" : plan && (i < at.index || at.done) ? "past" : ""}>
            <strong>{PART_NAME[p.k]}</strong>
            <span class="muted">until {whenText(p.ends, now)}</span>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}

/**
 * A session's line on the list of sessions, when it runs over days: the part that is on and what comes next ("Vote ·
 * Wrapping up starts Friday at 6 pm"), from the plan this device last saw. Nothing when the lab is off or no plan is known.
 */
export function SessionDaysLine({ session, now }: { session: string; now: number }) {
  const on = useOverDaysLab();
  const plan = useMemo(() => (on ? rememberedPlan(session) : null), [on, session]);
  if (!plan) return null;
  const { now: part, next } = upcomingText(plan, now);
  const whole = plan.parts.map((p) => `${PART_NAME[p.k]} until ${whenText(p.ends, now)}`).join("; ");
  return (
    <span class="days-line" title={whole}>
      <Icon name="sunmoon" size={12} />
      <span class="days-line-now">{part}</span>
      {next && <span class="days-line-next muted">{next}</span>}
    </span>
  );
}
