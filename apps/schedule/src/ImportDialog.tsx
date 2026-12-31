// Bringing calendars in: choose files, see what would be added, what is here already and what is left out and why, then one
// button. Importing only ever adds: an event already in the schedule is never overwritten. The last import can be taken back here.
import { BringFiles, type BroughtFile } from "@mini/bring/drop";
import { BusyButton, Button, Checkbox, Dialog, Disclosure, ErrorNote, LinkButton, Segmented } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { eventsSaid } from "./calendarFile";
import { readCalendars, withDayFirst } from "./calendarFiles";
import { ASK_FROM, ROOM_MAX, chosenEvents, type Calendar, type LastImport } from "./calendarPlan";
import { datedSaid, planImport, skippedSaid, type IcsEvent } from "./ics";
import { startOfDay, type Person, type ScheduleEvent } from "./model";

export interface ImportDialogProps {
  /** Files already chosen elsewhere in Mini: read at once. */
  files?: BroughtFile[] | null;
  host: Person;
  /** Looks an id up where the events would be kept, and how many events are there. */
  existing: (id: string) => ScheduleEvent | undefined;
  held: number;
  /** Kept as Only me events (a shared schedule), or in a schedule that is this person's alone already. */
  onlyMe: boolean;
  /** Others in this shared schedule see when this person is busy with their Only me events (busy.ts). */
  othersSeeBusy?: boolean;
  /** Whether one of them can be shared here afterwards. */
  mayShare?: boolean | undefined;
  last: LastImport | null;
  /** Writes the events, says what happened and closes. `left` is how many of the files' events did not come. */
  onAdd: (events: IcsEvent[], from: string, left: number, onProgress: (done: number) => void) => Promise<void>;
  onTakeBack: () => void;
  onClose: () => void;
}

/** How many skipped events are listed by name. */
const LISTED = 20;
const dayWords = (ts: number): string => new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

export function ImportDialog({ files = null, host, existing, held, onlyMe, othersSeeBusy, mayShare = true, last, onAdd, onTakeBack, onClose }: ImportDialogProps) {
  const [calendars, setCalendars] = useState<Calendar[] | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [range, setRange] = useState<"today" | "all" | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const asked = useRef(0);
  const today = useMemo(() => startOfDay(Date.now()), []);
  const busy = done !== null;
  // Counted before the import began: while it runs, what it adds is in the schedule already and is not in its own way.
  const before = useRef(held);
  if (!busy) before.current = held;
  const room = Math.max(0, ROOM_MAX - before.current);

  const ticked = (calendars ?? []).filter((c) => !off.has(c.key));
  // Reading everything twice is cheap beside drawing it, and both answers are needed to know which one to offer first.
  const view = useMemo(() => {
    const all = chosenEvents(ticked, { fromToday: false, today });
    const asks = all.past >= ASK_FROM || (all.past > 0 && all.events.length > room);
    const from = asks ? range ?? "today" : "all";
    const chosen = from === "today" ? chosenEvents(ticked, { fromToday: true, today }) : all;
    return { asks, from, chosen, plan: planImport(chosen.events, existing) };
  }, [calendars, off, range]);
  const { asks, from, chosen, plan } = view;
  const n = plan.add.length;
  const tooMany = n > room;
  const unsure = ticked.find((c) => c.csv?.unsure)?.csv;

  async function choose(files: BroughtFile[]): Promise<void> {
    const mine = ++asked.current;
    setReading(true);
    setProblems([]);
    const read = await readCalendars(files, host);
    if (mine !== asked.current) return;
    setReading(false);
    setProblems(read.problems);
    setCalendars(read.calendars.length ? read.calendars : null);
    setOff(new Set());
    setRange(null);
    setListOpen(false);
  }
  useEffect(() => { if (files) void choose(files); }, [files]);
  function tick(key: string, on: boolean): void {
    const next = new Set(off);
    if (on) next.delete(key);
    else next.add(key);
    setOff(next);
  }
  async function run(): Promise<void> {
    if (busy || !n || tooMany) return;
    setDone(0);
    const [one] = ticked;
    try { await onAdd(plan.add, ticked.length === 1 && one ? one.name : `${ticked.length} calendars`, chosen.skipped.length + plan.same + plan.changed.length, setDone); }
    finally { setDone(null); }
  }

  const wayOut = asks && from === "all" ? ticked.length > 1 ? "Choose fewer calendars, or From today on." : "Choose From today on." : ticked.length > 1 ? "Choose fewer calendars." : "";
  const empty = chosen.events.length === 0 && chosen.skipped.length === 0;
  const found = n === 0
    ? ticked.length === 0 ? "Choose a calendar to bring in." : empty && !chosen.past ? "There are no events in it." : "There is nothing new to add."
    : onlyMe
      ? `${eventsSaid(n)} can be added as Only me events. They stay on this device${othersSeeBusy ? "; others here see only when you are busy" : ""}.${mayShare ? " To share one, open it and choose Everyone here." : ""}`
      : `${eventsSaid(n)} can be added to your schedule on this device.`;
  return (
    <Dialog title="Import events" width={480} canEscape={() => !busy} onClose={() => { if (!busy) onClose(); }}
      sub="Bring in a calendar from Google, Outlook, Apple or another tool. You see what it would add before anything changes."
      footer={<>
        <span class="grow" />
        <Button onClick={onClose} disabled={busy}>{calendars && n === 0 ? "Close" : "Cancel"}</Button>
        {n > 0 && !tooMany && <BusyButton kind="primary" busy={busy} busyLabel={n > 50 ? `Adding ${(done ?? 0).toLocaleString()} of ${n.toLocaleString()}…` : "Adding…"} onClick={() => void run()}>{`Add ${eventsSaid(n)}`}</BusyButton>}
      </>}>
      <div class="import-said">
        <BringFiles label="Calendar files" multiple accept=".ics,.zip,.csv,text/calendar,text/csv,application/zip" disabled={busy}
          buttonLabel={calendars ? "Choose other files" : "Choose files"} onFiles={(files) => void choose(files)}
          hint="An .ics file, a ZIP of calendars from Google, or a CSV file from Outlook." />
        {reading && <p role="status">Reading…</p>}
        {problems.length > 0 && <ErrorNote error={problems.slice(0, 3).join(" ") + (problems.length > 3 ? ` And ${problems.length - 3} more files could not be read.` : "")} />}
        {calendars && calendars.length > 1 && (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot keep its legend still while its list scrolls.
          <div class="import-choice" role="group" aria-label="Calendars">
            <span aria-hidden="true">Calendars</span>
            <div class="import-cals">
              {calendars.map((c) => <Checkbox key={c.key} checked={!off.has(c.key)} disabled={busy} label={c.name} sub={eventsSaid(c.read.events.length)} onChange={(on) => tick(c.key, on)} />)}
            </div>
          </div>
        )}
        {unsure?.unsure && calendars && (
          <div class="import-choice">
            <span aria-hidden="true">Dates in this file</span>
            <Segmented kind="choice" label="Dates in this file" value={unsure.dayFirst ? "day" : "month"} items={[{ value: "month", label: "Month first" }, { value: "day", label: "Day first" }]}
              onChange={(v) => setCalendars(withDayFirst(calendars, v === "day", host))} />
            <p class="muted">{`${unsure.unsure.text} is read as ${dayWords(unsure.unsure.day)}.`}</p>
          </div>
        )}
        {calendars && asks && (
          <div class="import-choice">
            <span aria-hidden="true">Which events</span>
            <Segmented kind="choice" label="Which events" value={from} items={[{ value: "today", label: "From today on" }, { value: "all", label: "Everything" }]} onChange={setRange} />
            <p class="muted">{from === "today" ? `${eventsSaid(chosen.past)} from before today ${chosen.past === 1 ? "stays" : "stay"} out.` : `${eventsSaid(chosen.past)} ${chosen.past === 1 ? "is" : "are"} from before today.`}</p>
          </div>
        )}
        {calendars && <div class="import-found" role="status">
          <p>{found}</p>
          {tooMany && <p class="import-over">{`A schedule holds ${ROOM_MAX.toLocaleString()} events, and there is room for ${room.toLocaleString()} more here.${wayOut ? ` ${wayOut}` : ""}`}</p>}
          {plan.same > 0 && <p>{plan.same === 1 ? "1 is" : `${plan.same.toLocaleString()} are`} already in your schedule and will be left as {plan.same === 1 ? "it is" : "they are"}.</p>}
          {plan.changed.length > 0 && <p>{plan.changed.length === 1 ? "1 is" : `${plan.changed.length.toLocaleString()} are`} already in your schedule and {plan.changed.length === 1 ? "differs" : "differ"} from the file. Nothing is overwritten: {plan.changed.length === 1 ? "it stays as it is" : "they stay as they are"} here.</p>}
          {chosen.twice > 0 && <p>{chosen.twice === 1 ? "1 is in more than one of these calendars and comes in once." : `${chosen.twice.toLocaleString()} are in more than one of these calendars and come in once.`}</p>}
          {chosen.dated.length > 0 && n > 0 && <p>{datedSaid(chosen.dated)}</p>}
          {chosen.shortened > 0 && n > 0 && <p>{chosen.shortened === 1 ? "1 has" : `${chosen.shortened.toLocaleString()} have`} a title, notes or a list of people longer than Schedule keeps, and will be shortened.</p>}
          {n > 0 && <p class="muted">{plan.add.some((e) => e.remind) ? "Their reminders come along, for you alone, and show while reminders are on in More. Attachments and guests’ answers do not." : "Attachments and guests’ answers do not come along."}</p>}
          {chosen.skipped.length > 0 && <>
            <p>{skippedSaid(chosen.skipped)}</p>
            <Disclosure title="What was skipped" open={listOpen} onToggle={setListOpen}>
              <ul class="import-skipped" aria-label="What was skipped" tabIndex={chosen.skipped.length > 4 ? 0 : undefined /* long enough to scroll: the keyboard has to reach it */}>
                {chosen.skipped.slice(0, LISTED).map((s, i) => <li key={i}><strong>{s.title}</strong>: {s.reason}</li>)}
                {chosen.skipped.length > LISTED && <li>And {(chosen.skipped.length - LISTED).toLocaleString()} more.</li>}
              </ul>
            </Disclosure>
          </>}
        </div>}
        {!calendars && !reading && last && (
          <p class="muted">{`Last import: ${eventsSaid(last.items.length)} from ${last.name}, ${dayWords(last.at)}. `}<LinkButton size="inline" onClick={onTakeBack}>Take them back</LinkButton></p>
        )}
      </div>
    </Dialog>
  );
}
