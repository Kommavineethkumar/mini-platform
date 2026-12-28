// The import window as App opens it: which room the events go to, the record of the last import, and its way back, both from
// the message right after it and from the window later (docs/design/bring-and-keep.md).
import type { BroughtFile } from "@mini/bring/drop";
import { mini } from "@mini/sdk";
import { type MutableRef, useEffect, useRef, useState } from "preact/hooks";
import { eventsSaid } from "./calendarFile";
import { LAST_IMPORT_KEY, addEvents, readLastImport, remindersOf, takeBackEvents, takenBackWords, type ImportRoom, type LastImport } from "./calendarPlan";
import type { IcsEvent } from "./ics";
import { ImportDialog } from "./ImportDialog";
import type { Person } from "./model";
import { keepOwn } from "./ownRemindStore";

/** The button of the message after an import; the shell sends it back as `command toast.action`, which App hears. Not "Undo", which is for one event. */
export const TAKE_BACK = "Take them back";
/** The record is written while a long import runs, so a window that closes half way still leaves a way back. */
const SAVE_EVERY = 250;

export interface CalendarImportProps<R extends ImportRoom> {
  open: boolean;
  /** Files brought to Schedule from elsewhere in Mini: read as soon as the window is open. */
  files?: BroughtFile[] | null;
  onClose: () => void;
  /** Where an import goes here: this person's Only me events, their own personal schedule, or nowhere. Never a shared one. */
  to: "private" | "own" | null;
  roomFor: (isPrivate: boolean) => R | null;
  host: Person;
  /** How many events are in each of the two rooms. */
  held: (isPrivate: boolean) => number;
  othersSeeBusy: boolean;
  mayShare: boolean;
  /** Filled in with what the message's button does. */
  back: MutableRef<(() => void) | null>;
  /** Bring this day in sight: the first of what was added that is still to come, else the last of it. */
  show: (day: number) => void;
  explain: (e: unknown) => string;
  /** Clears what was said before, and says something: `wrong` as a problem. */
  say: (text: string | null, wrong?: boolean) => void;
}

/** The day to look at after an import: of the first event still to come, else of the latest one. */
export function dayToShow(events: readonly IcsEvent[], now: number): number | null {
  const starts = events.map((e) => e.value.start), coming = events.filter((e) => e.value.end > now).map((e) => e.value.start);
  return coming.length ? coming.reduce((a, b) => Math.min(a, b)) : starts.length ? starts.reduce((a, b) => Math.max(a, b)) : null;
}

/** Always there while the schedule is, so the message's button works after the window has closed. */
export function CalendarImport<R extends ImportRoom>(o: CalendarImportProps<R>) {
  const [target, setTarget] = useState<{ room: R; private: boolean } | null>(null);
  const [last, setLast] = useState<LastImport | null>(null);
  const now = useRef(o);
  now.current = o;

  const keep = async (next: LastImport | null): Promise<void> => {
    // Storage that refuses costs only the later take-back, never the import.
    try { await (next ? mini.kv.set(LAST_IMPORT_KEY, next) : mini.kv.delete(LAST_IMPORT_KEY)); } catch { /* see above */ }
  };
  const load = async (): Promise<LastImport | null> => { try { return readLastImport(await mini.kv.get(LAST_IMPORT_KEY)); } catch { return null; } };

  const close = (): void => { setTarget(null); now.current.onClose(); };
  const begin = (): void => {
    const { to, roomFor, say } = now.current;
    say(null);
    const room = to ? roomFor(to === "private") : null;
    if (!to || !room) { say("Events cannot be imported here right now.", true); close(); return; }
    setLast(null);
    setTarget({ room, private: to === "private" });
    void load().then((was) => setLast(was && was.private === (to === "private") ? was : null));
  };
  useEffect(() => { if (o.open) begin(); }, [o.open]);
  const here = (t: { room: R; private: boolean }): boolean => now.current.roomFor(t.private) === t.room;

  async function add(t: { room: R; private: boolean }, events: IcsEvent[], from: string, left: number, onProgress: (done: number) => void): Promise<void> {
    const record: LastImport = { name: from, at: Date.now(), private: t.private, items: [] };
    const { items, failure } = await addEvents(t.room, events, { goOn: () => here(t), onAdded: (soFar, done) => {
      onProgress(done);
      if (done % SAVE_EVERY === 0) void keep({ ...record, items: [...soFar] });
    } });
    // Elsewhere now: the storage in reach is another workspace's, and so is the screen.
    if (!here(t)) return;
    if (items.length) await keep({ ...record, items });
    const remind = remindersOf(events, items, Date.now());
    let quiet = "";
    // The events are there either way.
    if (remind.length) await keepOwn(remind).catch(() => { quiet = " Their reminders could not be kept."; });
    close();
    const day = items.length ? dayToShow(events.slice(0, items.length), Date.now()) : null;
    if (day !== null) now.current.show(day);
    const { say, explain } = now.current;
    if (failure !== undefined || items.length < events.length) {
      say(`${items.length.toLocaleString()} of ${eventsSaid(events.length)} ${items.length === 1 ? "was" : "were"} added. ${failure !== undefined ? `The rest could not be saved: ${explain(failure)}` : "The rest could not be saved."}`, true);
      return;
    }
    const said = `Added ${eventsSaid(items.length)}${t.private ? " as Only me events" : ""}.${left > 0 ? ` ${left.toLocaleString()} ${left === 1 ? "was" : "were"} left out.` : ""}${quiet}`;
    if (typeof mini.ui.toast === "function") mini.ui.toast(said, TAKE_BACK); else say(said);
  }

  async function takeBack(): Promise<void> {
    close();
    const { say, roomFor, explain } = now.current;
    say(null);
    const record = await load();
    const room = record ? roomFor(record.private) : null;
    if (!record || !room) { say("There is no import to take back here.", true); return; }
    // Before its events are read a room looks empty: they would all count as gone, and the way back would be forgotten.
    if (room.status === "loading") { say("Your schedule is still opening. Try again in a moment.", true); return; }
    const t = { room, private: record.private };
    const { failure, ...result } = await takeBackEvents(room, record.items, { goOn: () => here(t) });
    if (!here(t)) return;
    if (failure !== undefined) { say(`${takenBackWords(result)} The rest could not be taken back: ${explain(failure)}`, true); return; }
    await keep(null);
    const said = takenBackWords(result);
    if (typeof mini.ui.toast === "function") mini.ui.toast(said); else say(said);
  }
  o.back.current = () => void takeBack();
  useEffect(() => () => { o.back.current = null; }, []);

  // The room it was opened for went away (another workspace, a closed schedule): the window goes with it.
  const showing = o.open && target && here(target) ? target : null;
  return showing && (
    <ImportDialog files={o.files ?? null} host={o.host} existing={(id) => showing.room.get(id)?.value} held={o.held(showing.private)} onlyMe={showing.private} othersSeeBusy={o.othersSeeBusy} mayShare={o.mayShare}
      last={last} onAdd={(events, from, left, onProgress) => add(showing, events, from, left, onProgress)} onTakeBack={() => void takeBack()} onClose={close} />
  );
}
