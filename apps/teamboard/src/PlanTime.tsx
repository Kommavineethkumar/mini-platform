// "Plan time" under a task's due date: a small panel with the next open times on the person's Schedule, one press to set one
// aside, and a line further down that says when the task is planned (taskTime.ts has the rules and the words). The time is an Only me
// event on Schedule. Nothing is written on the task, and the line is read from Schedule when the task opens and whenever the
// person comes back to it, so an event that was moved or deleted there is never shown as it was.
//
// No Schedule here, one that is switched off, refuses or answers oddly: no control and no line, and nothing said about it.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, PLAN_WIDTH, TimesPanel, actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { onBack } from "./onBack";
import {
  ADD_EVENT, BOARD_APP, LENGTH_KEY, PLANNED, UNDO_EVENT, addInput, canPlan, openDay, openForm, plannedWords, readLength, readPlanned, type Length, type PlanTask, type PlannedSlot, type Slot,
} from "./taskTime";
import { WAITS, whyNot, write } from "./write";

const FAILED = "That time was not added.";
export const NOT_ADDED = `${FAILED} Try again.`;
export const place = () => { const c = mini.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };

/** Another app's action, or null when it is refused, waits for an approval or fails: this part of Board just goes without. For reads: a change is waited for (write.ts). */
export async function ask(action: string, input: unknown): Promise<unknown> {
  try {
    const r = await mini.invoke(action, input);
    return r.status === "ok" ? r.output ?? {} : null;
  } catch { return null; }
}

/**
 * `button` opens the `panel` of open times, `said` is what the last press did and stands right by it, and `line` is what Schedule
 * has planned for this task already. Each is null while there is nothing to offer or say.
 */
export function usePlanTime({ task, due, today, done }: { task: PlanTask; due: string; today: string; done: boolean }): Record<"button" | "said" | "panel" | "line", ComponentChildren> {
  const [can, setCan] = useState(false);
  const [planned, setPlanned] = useState<PlannedSlot[]>([]);
  const [undo, setUndo] = useState<{ id: string; version: number; start: number; end: number }>();
  const [busy, setBusy] = useState<"add" | "undo">();
  /** The last thing that happened, when the planned line does not say it already. */
  const [note, setNote] = useState("");
  const [length, setLength] = useState<Length>("60");
  const [at, setAt] = useState<{ x: number; y: number }>();
  const opener = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  const reads = useRef(0);
  const here = useRef("");

  /** What Schedule has for this task now. A late answer, or one from a workspace that was left, is dropped. */
  const read = async () => {
    const n = ++reads.current;
    const was = place();
    const current = () => reads.current === n && was === here.current && was === place();
    let able = false;
    try { able = canPlan(await actionsHere(mini)); } catch { /* cannot tell: nothing is offered */ }
    const out = able && current() ? await ask(PLANNED, { app: BOARD_APP, tasks: [task.id] }) : null;
    if (!current()) return;
    const now = readPlanned(out, task.id, Date.now());
    setCan(out !== null);
    setPlanned(now);
    // Undo stands only while the event is where it was put; Schedule checks the rest when it is pressed.
    setUndo((u) => (u && now.some((p) => p.eventId === u.id && p.start === u.start && p.end === u.end) ? u : undefined));
  };
  const reread = useRef(read);
  reread.current = read;
  useEffect(() => {
    here.current = place();
    const again = () => { if (!working.current) void reread.current(); };
    again();
    const off = onBack(again);
    let live = true;
    void Promise.resolve().then(() => mini.kv.get(LENGTH_KEY)).then((v) => { if (live) setLength(readLength(v)); }).catch(() => { /* the usual hour */ });
    return () => { live = false; here.current = ""; off(); };
  }, [task.id]);

  const chooseLength = (l: Length) => {
    setLength(l);
    void Promise.resolve().then(() => mini.kv.set(LENGTH_KEY, l)).catch(() => { /* for this task only */ });
  };

  /** Runs one change at a time; a second press while it runs does nothing. */
  const change = async (kind: "add" | "undo", run: (still: () => boolean) => Promise<string>) => {
    if (working.current) return;
    working.current = true;
    const was = here.current;
    const still = () => here.current !== "" && here.current === was && was === place();
    setBusy(kind); setNote("");
    let said: string;
    try { said = await run(still); } catch (e) { said = kind === "add" ? whyNot(e, FAILED, NOT_ADDED) : whyNot(e, "It is still on your Schedule.", "Could not undo that. Open it in Schedule instead."); }
    working.current = false;
    if (!still()) return;
    await read();
    if (!still()) return;
    setBusy(undefined); setNote(said);
  };

  const add = (s: Slot) => change("add", async (still) => {
    const out = (await write(ADD_EVENT, addInput(task, s), () => { if (still()) setNote(WAITS); })) as { created?: unknown; id?: unknown; version?: unknown; message?: unknown };
    if (out.created !== true) return typeof out.message === "string" ? out.message.slice(0, 200) : NOT_ADDED;
    if (still() && typeof out.id === "string" && typeof out.version === "number") {
      const { id, version } = out;
      setPlanned((now) => [...now, { ...s, eventId: id }].sort((a, b) => a.start - b.start));
      setUndo({ id, version, start: s.start, end: s.end });
    }
    return "";
  });
  const takeBack = () => {
    const u = undo;
    if (!u) return;
    // The button that was pressed goes with the line.
    opener.current?.focus();
    void change("undo", async (still) => {
      const out = await write(UNDO_EVENT, { id: u.id, version: u.version }, () => { if (still()) setNote(WAITS); }) as { removed?: unknown; message?: unknown } | null;
      if (still()) { setUndo(undefined); setNote(""); }
      if (out?.removed === true) return "Taken off your Schedule.";
      return typeof out?.message === "string" ? out.message.slice(0, 200) : "Could not undo that. Open it in Schedule instead.";
    });
  };

  if (!can) return { button: null, said: null, panel: null, line: null };
  // What this person just set aside is said where they pressed, with the way to take it back. The rest is known, not news.
  const fresh = undo && planned.filter((p) => p.eventId === undo.id), known = undo ? planned.filter((p) => p.eventId !== undo.id) : planned;
  const news = busy === "add" ? (note ? "" : "Adding it to your Schedule…") : fresh ? plannedWords(fresh, today) : "", fact = plannedWords(known, today, done ? "" : due);
  const first = known[0];
  return {
    button: !done || at ? (
      <button ref={opener} type="button" class="btn ghost sm" aria-haspopup="dialog" aria-expanded={!!at} aria-disabled={!!busy}
        onClick={(e) => {
          if (working.current) return;
          const r = e.currentTarget.getBoundingClientRect();
          setNote("");
          setAt(at ? undefined : { x: Math.max(8, Math.min(r.left, window.innerWidth - PLAN_WIDTH - 8)), y: r.bottom + 4 });
        }}>{planned.length ? "Plan more time" : "Plan time"}</button>
    ) : null,
    said: news || note ? (
      <div class="plan-line" aria-busy={!!busy}>
        {news && <span class="plan-words"><Icon name="cal" size={12} />{news}</span>}
        {fresh && busy !== "add" && <button type="button" class="btn ghost sm" aria-label="Undo planning this time" aria-disabled={!!busy} onClick={takeBack}>Undo</button>}
        {note && <span class="muted">{note}</span>}
      </div>
    ) : null,
    panel: <>
      <span class="sr-only" role="status">{[note, news || fact].filter(Boolean).join(" ")}</span>
      {at && <TimesPanel at={at} label="Plan time for this task" ask={ask} length={length} onLength={chooseLength} due={due} today={today} onClose={() => setAt(undefined)}
        onPick={(s) => { setAt(undefined); void add(s); }}
        onForm={(slot) => { setAt(undefined); mini.ui.openView(openForm(task, length, slot, Date.now())); }} />}
    </>,
    line: first ? (
      <div class="plan-line">
        <span class="plan-words"><Icon name="cal" size={12} />{fact}</span>
        <button type="button" class="btn ghost sm" aria-label="Open in Schedule" title="Open in Schedule" onClick={() => mini.ui.openView(openDay(first.day, Date.now()))}>Open</button>
      </div>
    ) : null,
  };
}
