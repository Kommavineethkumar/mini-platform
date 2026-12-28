// The start page: what stands beside the list while no note is open. One place to write, the note to carry on with, what is due,
// today's page of the journal and the pinned notes. It asks for nothing and keeps nothing: all of it is in the notes themselves,
// and a part with nothing in it is not there.
import { homeWeek } from "@mini/types/region";
import { Button, Checkbox, Icon, Kbd, ago, formatShortcut } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { useLocalDay } from "../bringback/useLocalDay";
import { CAN_DO_LABEL, showCanDo } from "../canDo";
import { cardOf } from "../cards/model";
import type { NoteView } from "../core";
import { KIND_ICON } from "../kinds";
import { Cover } from "../look/Cover";
import { lookOf } from "../look/model";
import { MoodFace } from "../today/MoodFace";
import { dateOf, dayWord } from "../today/model";
import { questionFor } from "../today/questions";
import type { ForStart } from "../today/useToday";
import { todosIn, withoutDate, type Todo } from "../todos/model";
import type { Announce } from "../ui/types";
import { carryOn, dueSoon, openingOf, pinsOf } from "./model";
import "./start.css";

export interface StartPageProps {
  notes: readonly NoteView[];
  /** Others write in these notes too. */
  shared: boolean;
  startNew: () => Promise<unknown>;
  /** Beside the place to write: "Start from a template…". */
  more: ComponentChildren;
  open: (id: string) => void; openTodo: (todo: Todo) => void;
  /** Answers why not in words, or null. */
  tick: (todo: Todo, done: boolean) => Promise<string | null>;
  /** The To-dos page, where there is one. */
  allTodos: (() => void) | undefined;
  /** The journal, while it is on. */
  journal: ForStart | undefined;
  announce: Announce;
}

const changed = (n: NoteView): string => ago(n.updatedAt);
function Mark({ note, size = 15 }: { note: NoteView; size?: number }) {
  const { icon } = lookOf(note);
  return icon ? <span class="look-icon start-mark" aria-hidden="true">{icon}</span> : <span class="start-mark" aria-hidden="true"><Icon name={KIND_ICON[cardOf(note).kind]} size={size} /></span>;
}

export function StartPage(p: StartPageProps) {
  const today = useLocalDay(true), { notes, journal } = p;
  // Today's page has a place of its own here, so it is not also the note to carry on with.
  const skip = useMemo(() => new Set(journal?.entry ? [journal.entry.id] : []), [journal?.entry?.id]);
  const { lead, rest } = useMemo(() => carryOn(notes, skip), [notes, skip]);
  const pins = useMemo(() => pinsOf(notes, new Set([...skip, ...(lead ? [lead.id] : [])])), [notes, skip, lead]);
  const todos = useMemo(() => todosIn(notes, today), [notes, today]);
  const aside = !!journal || todos.some((t) => t.due !== null);
  return (
    <div class="start" data-mini-region="start" data-mini-region-label="Start page">
      <div class="start-in">
        <h2 class="start-day">{dateOf(today).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</h2>
        <div class="start-write">
          <button type="button" class="start-field" onClick={() => void p.startNew()}><Icon name="edit" size={16} /><span class="start-ph">Capture a thought</span><Kbd>{formatShortcut("Mod+N")}</Kbd></button>
          {p.more}
        </div>
        {lead && (
          <section aria-labelledby="start-on">
            <h3 id="start-on">{p.shared ? "Changed last" : "Carry on"}</h3>
            <Lead note={lead} open={p.open} />
            {rest.length > 0 && <ul class="start-rows">{rest.map((n) => (
              <li key={n.id}><button type="button" onClick={() => p.open(n.id)}><Mark note={n} /><span class="start-title" dir="auto">{n.title}</span><span class="start-when">{changed(n)}</span></button></li>
            ))}</ul>}
          </section>
        )}
        {aside && <div class="start-two">
          <DueList {...p} todos={todos} today={today} />
          {journal && <Journal journal={journal} today={today} />}
        </div>}
        {pins.length > 0 && (
          <section aria-labelledby="start-pins">
            <h3 id="start-pins">Pinned</h3>
            <ul class="start-pins">{pins.map((n) => <Pin key={n.id} note={n} open={p.open} />)}</ul>
          </section>
        )}
        <button type="button" class="start-can-do" onClick={showCanDo}><Icon name="sun" size={16} /><span>{CAN_DO_LABEL}<span class="start-meta">Look around, and turn on what helps you</span></span><Icon name="right" size={14} /></button>
      </div>
    </div>
  );
}

function Lead({ note, open }: { note: NoteView; open: (id: string) => void }) {
  const { cover, at } = lookOf(note), card = cardOf(note), words = openingOf(card);
  return (
    <button type="button" class="start-lead" onClick={() => open(note.id)}>
      {cover && <span class="start-lead-cover"><Cover cover={cover} at={at} /></span>}
      <span class="start-lead-in">
        <span class="start-lead-title"><Mark note={note} size={17} /><span dir="auto">{note.title}</span></span>
        {words && <span class="start-words" dir="auto">{words}</span>}
        <span class="start-meta">{changed(note)}{card.open > 0 && <span>{card.open} open {card.open === 1 ? "to-do" : "to-dos"}</span>}{card.tags.slice(0, 2).map((t) => <span key={t}>#{t}</span>)}</span>
      </span>
    </button>
  );
}

function Pin({ note, open }: { note: NoteView; open: (id: string) => void }) {
  const { cover, at, icon } = lookOf(note);
  return (
    <li><button type="button" class="start-pin" data-covered={cover ? "" : undefined} onClick={() => open(note.id)}>
      {cover && <span class="start-pin-cover"><Cover cover={cover} at={at} /></span>}
      <span class="start-pin-in">{(icon || !cover) && <Mark note={note} />}<span class="start-title" dir="auto">{note.title}</span></span>
    </button></li>
  );
}

/** A to-do that is ticked here stays, struck through, until the person leaves the page: a slip is taken back where it was made. */
function DueList({ todos, today, tick, openTodo, allTodos, announce }: StartPageProps & { todos: readonly Todo[]; today: string }) {
  const [ticked, setTicked] = useState<ReadonlyMap<string, Todo>>(new Map()), [why, setWhy] = useState("");
  const place = useRef<string[]>([]), busy = useRef(new Set<string>());
  const due = useMemo(() => dueSoon(todos, today, homeWeek().first), [todos, today]);
  const by = new Map([...due.items.map((t) => [idOf(t), t] as const), ...ticked]);
  // Each keeps the place it had when it was first shown.
  place.current = [...place.current.filter((k) => by.has(k)), ...[...by.keys()].filter((k) => !place.current.includes(k))];
  if (!by.size) return null;
  const change = async (t: Todo) => {
    const key = idOf(t), done = !ticked.has(key);
    if (busy.current.has(key)) return;
    busy.current.add(key); setWhy("");
    setTicked((m) => { const n = new Map(m); if (done) n.set(key, t); else n.delete(key); return n; });
    const no = await tick(t, done);
    busy.current.delete(key);
    if (no) { setWhy(no); setTicked((m) => { const n = new Map(m); if (done) n.delete(key); else n.set(key, t); return n; }); }
    announce(no ?? `${done ? "Ticked" : "Unticked"} “${t.shown}”.`);
  };
  return (
    <section aria-labelledby="start-due">
      <h3 id="start-due">To-dos due</h3>
      <ul class="start-due">{place.current.map((key) => {
        const t = by.get(key), done = ticked.has(key);
        if (!t) return null;
        const said = t.due ? withoutDate(t.shown, t.due, today) : t.shown;
        const late = !done && !!t.due && t.due < today;
        return (
          <li key={key} data-done={done ? "" : undefined}>
            <Checkbox checked={done} onChange={() => void change(t)} label={<span class="sr-only">{said}</span>} />
            <button type="button" onClick={() => openTodo(t)} title={`Open “${t.note}”`}><span class="start-todo" dir="auto">{said}</span><span class="start-from"><span class="start-title" dir="auto">{t.note}</span></span></button>
            <span class="start-when" data-late={late ? "" : undefined}>{t.due ? dayWord(t.due, today) : ""}</span>
          </li>
        );
      })}</ul>
      {why && <p class="start-why" role="alert">{why}</p>}
      {due.more > 0 && (allTodos ? <Button size="sm" kind="ghost" class="start-all" onClick={allTodos}>{due.more} more on To-dos</Button> : <p class="start-none">And {due.more} more</p>)}
    </section>
  );
}
/** The same to-do before and after its line moved: its note and its words. */
const idOf = (t: Todo): string => `${t.noteId}\n${t.text}`;

function Journal({ journal, today }: { journal: ForStart; today: string }) {
  const { entry, before } = journal, question = questionFor(today);
  return (
    <section aria-labelledby="start-today">
      <h3 id="start-today">Today’s page</h3>
      <button type="button" class="start-today" onClick={() => journal.open(entry ? {} : { question })}>
        {entry?.mood && <span class="start-mood"><MoodFace mood={entry.mood} size={20} /><span class="sr-only">Mood: {entry.mood}. </span></span>}
        {entry ? <span class="start-words" dir="auto">{entry.opening || entry.moodWords || "Go on writing"}</span> : <span class="start-ask"><span>{question}</span><span class="start-meta">Write a few lines about today</span></span>}
      </button>
      {before.length > 0 && <>
        <h4>On this day</h4>
        <ul class="start-before">{before.slice(0, 2).map((b) => (
          <li key={b.entry.day}><button type="button" onClick={() => journal.openNote(b.entry.id)}><span class="start-when">{b.ago}</span><span class="start-words" dir="auto">{b.entry.opening || b.entry.moodWords || b.entry.mood}</span></button></li>
        ))}</ul>
      </>}
    </section>
  );
}
