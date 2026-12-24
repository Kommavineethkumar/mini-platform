// Labs: the two dialogs of planned commands. Plan one: the command, how long, and an open time from the person's Schedule. And the
// list of what is planned. useRunTime.tsx keeps the plans and adds the events; what may be planned and the words are in plan.ts.
import { mini } from "@mini/sdk";
import { Button, DateField, Dialog, EmptyPanel, Field, Icon, IconButton, Segmented, Skeleton, TimeField } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  LENGTHS, OPEN_TIME, clockWords, dayOf, dayWords, folderWords, instant, lengthWords, listed, readTimes, refusal, roundedUp, takenOff, timeOf, whenWords,
  type OnSchedule, type Plan,
} from "./plan";
import { exactly, between, type Usual } from "./usual";
import "./plan.css";

export type Draft = Pick<Plan, "id" | "command" | "cwd" | "start" | "minutes">;

const OFFERED = 3;
const DEFAULT_MINUTES = 15;
const HALF_HOUR = 30 * 60_000;
const OTHER = "other";

export function PlanDialog(p: { command: string; cwd: string; usual(command: string, cwd: string): Usual | null; onAdd(d: Draft): Promise<string | null>; onClose(): void }) {
  // One id for as long as the dialog is open: Schedule adds one event for it, however often Add is pressed.
  const [id] = useState(() => crypto.randomUUID());
  const [command, setCommand] = useState(p.command);
  const [picked, setPicked] = useState<number | null>(null);
  const [found, setFound] = useState<{ minutes: number; times: number[]; incomplete: boolean } | { minutes: number; times: null }>();
  const [tries, setTries] = useState(0);
  const [when, setWhen] = useState<number | typeof OTHER | null>(null);
  const [other, setOther] = useState(() => { const next = Math.ceil((Date.now() + 1) / HALF_HOUR) * HALF_HOUR; return { day: dayOf(next), time: timeOf(next) }; });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const adding = useRef(false);

  const line = command.trim(), why = refusal(command);
  const usual = line && !why ? p.usual(line, p.cwd) : null;
  const usually = usual ? roundedUp(usual.varies ? usual.high : usual.ms) : null;
  const minutes = picked ?? usually ?? DEFAULT_MINUTES;
  const lengths = [...new Set([...LENGTHS, ...(usually ? [usually] : [])])].sort((a, b) => a - b);

  useEffect(() => {
    let live = true;
    void mini.invoke(OPEN_TIME, { minutes, limit: OFFERED }).then((r) => (r.status === "ok" ? readTimes(r.output, Date.now()) : null), () => null).then((out) => {
      if (live) setFound(out ? { minutes, times: out.times.slice(0, OFFERED), incomplete: out.incomplete } : { minutes, times: null });
    });
    return () => { live = false; };
  }, [minutes, tries]);
  // An answer for another length is not one for this.
  const times = found?.minutes === minutes ? found.times : undefined;
  const chosen = when !== null && (when === OTHER || times?.includes(when)) ? when : times === undefined ? null : times?.[0] ?? OTHER;
  const start = chosen === OTHER ? instant(`${other.day}T${other.time}`) : chosen;
  const now = Date.now();

  const ready = !!line && !why && start !== null && !busy;
  const add = async () => {
    if (!ready || start === null || adding.current) return;
    adding.current = true;
    setBusy(true); setError(null);
    try { setError(await p.onAdd({ id, command: line, cwd: p.cwd, start, minutes })); }
    finally { adding.current = false; setBusy(false); }
  };
  const choose = (v: number | typeof OTHER) => { setWhen(v); setError(null); };
  const card = (v: number | typeof OTHER, words: ComponentChildren) => (
    <label key={v} class="rt-card" data-on={chosen === v ? "" : undefined}>
      <input type="radio" class="sr-only" name="rt-when" checked={chosen === v} onChange={() => choose(v)} />{words}
    </label>
  );

  return (
    <Dialog title="Plan a command" sub="Open the event when it is time, and Terminal puts the command at the prompt. It does not run by itself." width={480} onClose={p.onClose}
      footer={<><span class="rt-gap" /><Button onClick={p.onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={() => void add()}>{busy ? "Adding…" : "Add to Schedule"}</Button></>}>
      <div class="rt-form">
        <div class="rt-part">
          <Field label="Command" mono autoFocus={!p.command} value={command} placeholder="npm run release" error={why ?? undefined}
            onInput={(v) => { setCommand(v); setError(null); }} onEnter={() => void add()} />
          <span class="rt-fact" title={p.cwd || undefined}><Icon name="folder" size={12} /><span class="sr-only">In the folder </span><span>{folderWords(p.cwd)}</span></span>
        </div>
        <div class="rt-part">
          <span class="rt-label" aria-hidden="true">How long</span>
          <Segmented kind="choice" label="How long" value={String(minutes)} onChange={(v) => { setPicked(Number(v)); setError(null); }}
            items={lengths.map((m) => ({ value: String(m), label: lengthWords(m) }))} />
          {usual && <span class="rt-fact"><Icon name="clock" size={12} />Usually takes {usual.varies ? between(usual.low, usual.high) : exactly(usual.ms)}</span>}
        </div>
        <fieldset class="rt-part rt-when" aria-busy={times === undefined}>
          <legend class="rt-label">When</legend>
          {times === undefined && <span class="sr-only" role="status">Looking for open times on your Schedule…</span>}
          <div class="rt-cards">
            {times === undefined && Array.from({ length: OFFERED }, (_, i) => <div key={i} class="rt-card" aria-hidden="true"><Skeleton width="56%" height={10} /><Skeleton width="72%" height={12} /></div>)}
            {times?.map((t) => card(t, <><span class="rt-day">{dayWords(t, now)}</span><b>{clockWords(t)}</b></>))}
          </div>
          {times === null && <p class="rt-note" role="status">Schedule did not answer. <button type="button" class="rt-link" onClick={() => { setFound(undefined); setTries((n) => n + 1); }}>Try again</button></p>}
          {times?.length === 0 && <p class="rt-note" role="status">No time this long is open in the next four weeks.</p>}
          {found?.times?.length && found.incomplete ? <p class="rt-note">Some events could not be read, so one of these may be taken.</p> : null}
          {card(OTHER, <span>Another time</span>)}
          {chosen === OTHER && (
            <div class="rt-other">
              <DateField label="Day" value={other.day} min={dayOf(now)} onInput={(day) => { setOther((o) => ({ ...o, day })); choose(OTHER); }} />
              <TimeField label="Time" value={other.time} onInput={(time) => { setOther((o) => ({ ...o, time })); choose(OTHER); }} />
            </div>
          )}
        </fieldset>
        {error && <p class="rt-error" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}

export function PlannedList(p: { plans: readonly Plan[]; on: OnSchedule | null; onPut(plan: Plan): void; onRemove(plan: Plan): Promise<string>; onClose(): void }) {
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  /** The row that took the place of a removed one gets the keyboard. */
  const land = useRef<number | null>(null);
  const now = Date.now(), rows = listed(p.plans, p.on, now);
  useLayoutEffect(() => {
    if (land.current === null) return;
    const all = body.current?.querySelectorAll<HTMLElement>(".rt-put button");
    (all?.[Math.min(land.current, all.length - 1)] ?? body.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>("[data-rt-close] button"))?.focus();
    land.current = null;
  }, [rows.length]);
  const remove = async (plan: Plan, i: number) => {
    if (busy) return;
    setBusy(plan.id); setSaid("");
    land.current = i;
    try { setSaid(await p.onRemove(plan)); } catch { land.current = null; setSaid("Could not remove that. Try again."); }
    setBusy(null);
  };
  return (
    <Dialog title="Planned commands" sub="Each waits at the prompt until you press Enter. None runs by itself." width={480} onClose={p.onClose}
      footer={<><span class="rt-gap" /><span data-rt-close=""><Button onClick={p.onClose}>Close</Button></span></>}>
      <div ref={body} class="rt-form">
        {rows.length ? (
          <ul class="rt-list" aria-label="Planned commands">
            {rows.map((x, i) => (
              <li key={x.id}>
                <div class="rt-what">
                  <code title={x.command}>{x.command}</code>
                  <span class="rt-facts">
                    <span class="rt-fact"><Icon name="cal" size={12} />{takenOff(x, p.on, now) ? "Not on your Schedule any more" : whenWords(x.start, now)}</span>
                    <span class="rt-fact" title={x.cwd || undefined}><Icon name="folder" size={12} /><span>{folderWords(x.cwd)}</span></span>
                  </span>
                </div>
                <span class="rt-put"><Button size="sm" label={`Put ${x.command} at the prompt`} onClick={() => p.onPut(x)}>Put at the prompt</Button></span>
                <IconButton icon="trash" label={`Remove ${x.command}`} disabled={busy === x.id} onClick={() => void remove(x, i)} />
              </li>
            ))}
          </ul>
        ) : <EmptyPanel icon="cal" size="compact" title="Nothing is planned" body="Plan the last command from More, and it shows here until its day is over." />}
        <p class="rt-note" role="status">{said}</p>
      </div>
    </Dialog>
  );
}
