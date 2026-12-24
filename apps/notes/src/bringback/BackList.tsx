// What the notes list shows of it (labs): "Back today" above the notes, with Done and Later on each row, and "Coming back", the
// notes that wait, by day. Every row is the list's own row (NoteRow), so it opens and reads like any other.
import { Button, Empty, Icon, MenuItem, Popover } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { NoteRow } from "../NoteRow";
import type { NoteView } from "../core";
import type { Picking } from "../picknotes/usePickNotes";
import { walkRows } from "../shelf/ShelfRail";
import { addDays, daysBetween, dayMonth, longDay, quickDate, quickDays, shortDay, type Back } from "./model";

/** The rows shown before "Show more": after a long time away the notes themselves stay in reach. */
export const BACK_FIRST = 5;
const PAGE = 100;

export type BackNote = NoteView & { snippet?: string };
/** A note that is back, or, for a while after Done or Later, what was done with it. */
export type BackEntry = { back: Back; note: BackNote; did?: undefined } | { back: Back; title: string; did: "done" | "later"; to: string | null };
export type LaterChoice = { day: string } | "pick";

/** Later, as a small menu: the near days with their dates, and any other. */
export function LaterButton({ name, today, onLater, kind }: { name?: string; today: string; onLater: (choice: LaterChoice, from: HTMLElement) => void; kind?: "ghost" }) {
  const [at, setAt] = useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  const close = () => { at?.from.focus({ preventScroll: true }); setAt(null); };
  const choose = (choice: LaterChoice) => { const from = at?.from; close(); if (from) onLater(choice, from); };
  return (
    <>
      <Button size="sm" kind={kind} class="back-later" haspopup="menu" expanded={!!at} label={name ? `Later: ${name}` : undefined}
        onClick={(e) => { const from = e.currentTarget as HTMLElement, box = from.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 4, from }); }}>Later<Icon name="down" size={12} /></Button>
      {at && (
        <Popover x={at.x} y={at.y} width={230} label="Bring back later" onClose={close}>
          {quickDays(today).slice(0, 3).map((q) => <MenuItem key={q.id} icon="clock" sub={quickDate(q, today)} onClick={() => choose({ day: q.day })}>{q.label}</MenuItem>)}
          <MenuItem icon="cal" onClick={() => choose("pick")}>Pick a day…</MenuItem>
        </Popover>
      )}
    </>
  );
}

const byRow = "button.item:not([data-exit])";

export function BackToday({ entries, today, openId, pick, onOpen, onDone, onLater, onUndo }: {
  entries: readonly BackEntry[]; today: string; openId: string | null; pick?: Picking;
  onOpen: (note: NoteView) => void; onDone: (b: Back) => void; onLater: (b: Back, choice: LaterChoice, from: HTMLElement) => void; onUndo: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const root = useRef<HTMLElement>(null);
  // A fold that would hide one row is not worth a button.
  const shown = all || entries.length <= BACK_FIRST + 1 ? entries : entries.slice(0, BACK_FIRST);
  const hidden = entries.length - shown.length;
  const showAll = () => {
    setAll(true);
    const next = entries[BACK_FIRST]?.back.id;
    setTimeout(() => root.current?.querySelector<HTMLElement>(`[data-back="${next}"] button`)?.focus(), 0);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the row buttons inside; those buttons stay the keyboard path
    <section ref={root} class="back-here back-today" aria-label="Back today" data-mini-region="note-list/back-today" data-mini-region-label="Back today" onKeyDown={(e) => walkRows(e, e.currentTarget.closest(".scroll"), byRow)}>
      <h2 class="sec">Back today</h2>
      <ul class="rows" aria-label="Back today">
        {shown.map((e) => (e.did ? (
          <li key={e.back.id} class="back-did" data-back={e.back.id}>
            <Icon name={e.did === "done" ? "check" : "clock"} size={13} />
            <span class="back-did-words"><span class="back-did-what">{e.did === "done" ? "Done" : `Back ${e.to === addDays(today, 1) ? "tomorrow" : dayMonth(e.to ?? today, today)}`}</span><bdi>{e.title}</bdi></span>
            <Button size="sm" kind="ghost" class="back-undo" onClick={() => onUndo(e.back.id)}>Undo<span class="sr-only">: {e.title}</span></Button>
          </li>
        ) : (
          <li key={e.back.id} class={`back-row${pick ? " pickable" : ""}`} data-back={e.back.id} data-picked={pick?.has(e.back.id) ? "" : undefined} data-open={openId === e.back.id ? "" : undefined} data-why={e.back.why ? "" : undefined}>
            <NoteRow note={e.note} query="" selected={openId === e.back.id} inTrash={false} peer={undefined} picked={pick?.has(e.back.id)} onPick={onOpen} />{pick?.box(e.note)}
            <div class="back-acts">
              <Button size="sm" class="back-done" label={`Done: ${e.note.title}`} onClick={() => onDone(e.back)}>Done</Button>
              <LaterButton name={e.note.title} kind="ghost" today={today} onLater={(choice, from) => onLater(e.back, choice, from)} />
              {e.back.day < today && <span class="back-since" title={`Back since ${longDay(e.back.day, today)}`}>Since {daysBetween(e.back.day, today) === 1 ? "yesterday" : dayMonth(e.back.day, today)}</span>}
            </div>
          </li>
        )))}
      </ul>
      {(hidden > 0 || (all && entries.length > BACK_FIRST + 1)) && (
        <div class="back-more">{hidden > 0 ? <Button size="sm" kind="ghost" onClick={showAll}>Show {hidden} more</Button> : <Button size="sm" kind="ghost" onClick={() => setAll(false)}>Show fewer</Button>}</div>
      )}
    </section>
  );
}

export function ComingBack({ entries, today, openId, last, pick, onOpen, onClose }: {
  entries: readonly { back: Back; note: BackNote }[] | null; today: string; openId: string | null;
  /** The row last on, which is the list's one Tab stop. */
  last: { current: string }; pick?: Picking; onOpen: (note: NoteView) => void; onClose: () => void;
}) {
  const [most, setMost] = useState(PAGE);
  const [, redraw] = useState(0);
  useEffect(() => { if (openId) last.current = openId; }, [openId]);
  if (!entries) return null;
  if (!entries.length) return <Empty icon="clock" title="Nothing is waiting" sub="Open a note and choose “Bring back…” under More to see it again on a day that suits." action={<Button size="sm" onClick={onClose}>Show all notes</Button>} />;
  const shown = entries.slice(0, most), stop = shown.some((e) => e.back.id === last.current) ? last.current : shown[0]?.back.id;
  const days = [...new Set(shown.map((e) => e.back.day))];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the row buttons inside; those buttons stay the keyboard path
    <section class="back-here back-waiting" aria-label="Coming back" data-mini-region="note-list/coming-back" data-mini-region-label="Coming back" onKeyDown={(e) => walkRows(e, e.currentTarget.closest(".scroll"), byRow)}
      onFocusIn={(e) => { const id = (e.target as HTMLElement).dataset.row; if (id && id !== last.current) { last.current = id; redraw((n) => n + 1); } }}>
      {days.map((day) => {
        const tomorrow = day === addDays(today, 1), name = tomorrow ? "Tomorrow" : longDay(day, today);
        return (
          <div key={day}>
            <h2 class="sec">{name}{tomorrow && <span class="sec-order">{shortDay(day, today)}</span>}</h2>
            <ul class="rows" aria-label={name}>
              {shown.filter((e) => e.back.day === day).map((e) => (
                <li key={e.back.id} class={pick ? "pickable" : undefined} data-picked={pick?.has(e.back.id) ? "" : undefined} data-why={e.back.why ? "" : undefined}>
                  <NoteRow note={e.note} query="" selected={openId === e.back.id} inTrash={false} tabStop={e.back.id === stop} peer={undefined} picked={pick?.has(e.back.id)} onPick={onOpen} />{pick?.box(e.note)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {entries.length > most && <div class="back-more"><Button size="sm" kind="ghost" onClick={() => setMost((n) => n + PAGE)}>Show {Math.min(PAGE, entries.length - most)} more</Button></div>}
    </section>
  );
}
