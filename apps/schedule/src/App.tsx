// Schedule: the events of a workspace or project, shared by everyone in it. The events are the entries of one
// collab room, so who sees an event is who is in the scope the room belongs to: a team workspace or project is
// shared through the Portal, a local workspace never leaves this device.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, CollabStatusPill, ErrorNote, Field, Icon, IconButton, Pill, PresenceStack, Segmented, Spinner, useCollabRoom } from "@mini/kit";
import { EventDialog } from "./EventDialog";
import { KIND_ICON, KIND_LABEL, WeekGrid } from "./WeekGrid";
import { draftOf, newDraft, type Draft } from "./form";
import {
  MINUTE, SCHEDULE_ROOM, addDays, eventProblem, rangeLabel, spanInDay, startOfDay, statusOf, upNext, validEvent, weekDays,
  type Entry, type Person, type ScheduleEvent, type WeekStart,
} from "./model";

type Room = CollabRoom<ScheduleEvent, never>;
type View = "week" | "day" | "agenda";
type Open = { mode: "new"; draft: Draft } | { mode: "edit"; id: string };

const VIEWS: { value: View; label: string }[] = [{ value: "week", label: "Week" }, { value: "day", label: "Day" }, { value: "agenda", label: "Agenda" }];
const DAY_MS = 1440 * MINUTE;

const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const explain = (e: unknown): string =>
  e instanceof CollabConflictError ? "Someone else changed this event a moment ago. Look at it again, then make your change." : e instanceof Error ? e.message : String(e);

/** Whether this person's clock reads 1–12 with AM and PM. */
function localeHour12(): boolean {
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { return true; }
}

/** Sunday where this person's week starts on Sunday, Monday everywhere else (and where the browser cannot say). */
function localeWeekStart(): WeekStart {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & { weekInfo?: { firstDay?: number }; getWeekInfo?: () => { firstDay?: number } };
    return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay === 7 ? 0 : 1;
  } catch { return 1; }
}

function dayWord(ts: number, now: number): string {
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function rangeTitle(days: number[]): string {
  const [first, last] = [days[0]!, days[days.length - 1]!];
  if (first === last) return new Date(first).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const format = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
  return format.formatRange(new Date(first), new Date(last));
}

const matches = (e: ScheduleEvent, q: string): boolean =>
  [e.title, e.host.name, e.notes ?? "", KIND_LABEL[e.kind], ...e.attendees.map((p) => p.name)].some((s) => s.toLowerCase().includes(q));

function JoinLink({ link, primary }: { link: string; primary?: boolean }) {
  return <a class={`btn sm ${primary ? "primary" : "ghost"} join`} href={link} target="_blank" rel="noopener noreferrer"><Icon name="play" size={12} /> Join</a>;
}

export function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const roomRef = useRef<Room | null>(null);
  const openGen = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [anchor, setAnchor] = useState(() => startOfDay(Date.now()));
  const [view, setView] = useState<View>(() => (typeof window !== "undefined" && window.innerWidth < 640 ? "day" : "week"));
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open | null>(null);
  const [hour12] = useState(localeHour12);
  const [weekStart] = useState(localeWeekStart);
  const rs = useCollabRoom<ScheduleEvent, never>(room);

  // A new scope key is another room: open it again (the old one closes itself).
  useEffect(() => {
    const c = collabApi();
    const openRoom = async () => {
      const gen = ++openGen.current;
      if (!c) { setError("This version of Mini cannot open a shared schedule. Update Mini and try again."); return; }
      roomRef.current?.close();
      try {
        const r = await c.room<ScheduleEvent, never>(SCHEDULE_ROOM, { validate: validEvent });
        if (gen !== openGen.current) { r.close(); return; }
        roomRef.current = r;
        setError(null);
        setOpen(null);
        setRoom(r);
        try { mini.ui.setTitle("Schedule", r.scope.label.project ?? r.scope.label.workspace); } catch { /* a host without titles */ }
      } catch (e) { if (gen === openGen.current) setError(explain(e)); }
    };
    void openRoom();
    const off = c?.onScope((s) => { const r = roomRef.current; if (!r || r.status === "closed" || s.key !== r.scope.key) void openRoom(); });
    return () => { off?.(); openGen.current++; roomRef.current?.close(); roomRef.current = null; };
  }, []);

  // "Now" moves: the line, what is live, and what is next are read from it.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Another version of the app may have written something this one cannot read: it is left alone, not shown.
  const events = useMemo<Entry<ScheduleEvent>[]>(
    () => rs.entries.filter((e) => eventProblem(e.value) === null).map((e) => ({ id: e.id, value: e.value })),
    [rs.entries],
  );
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => (q ? events.filter((e) => matches(e.value, q)) : events), [events, q]);
  const days = useMemo(() => (view === "day" ? [startOfDay(anchor)] : weekDays(anchor, weekStart)), [anchor, view, weekStart]);
  const next = useMemo(() => upNext(events, now, 3), [events, now]);
  const known = useMemo(() => {
    const people = new Map<string, Person>();
    for (const p of rs.peers) people.set(p.id, { id: p.id, name: p.name });
    for (const e of events) for (const p of [e.value.host, ...e.value.attendees]) if (!people.has(p.id)) people.set(p.id, p);
    return [...people.values()];
  }, [rs.peers, events]);

  if (error && !room) return <main class="schedule-app"><div class="boot"><ErrorNote error={error} /></div></main>;
  if (!room) return <main class="schedule-app"><div class="boot" role="status"><Spinner /> Opening the schedule…</div></main>;

  const scope = room.scope;
  const me: Person = { id: scope.self?.id ?? "me", name: scope.self?.name ?? "You" };
  const place = scope.label.project ?? scope.label.workspace;
  const audience = scope.kind === "personal" ? "Only you, on this device" : `Everyone in ${place}`;
  const readOnly = rs.readOnly;
  const step = view === "day" ? 1 : 7;
  const editing = open?.mode === "edit" ? events.find((e) => e.id === open.id) : undefined;

  const change = (id: string, value: ScheduleEvent) => { setNotice(null); room.update(id, value).catch((e) => setNotice(explain(e))); };
  const firstJoinable = next.find((e) => e.value.link && statusOf(e.value, now) !== "upcoming")?.id;

  const agenda = days
    .map((d) => ({ day: d, items: shown.filter((e) => spanInDay(e.value, d)).sort((a, b) => a.value.start - b.value.start) }))
    .filter((g) => g.items.length > 0);

  return (
    <main class="schedule-app">
      <header class="bar">
        <div class="group">
          <IconButton icon="left" label={view === "day" ? "Previous day" : "Previous week"} onClick={() => setAnchor(addDays(startOfDay(anchor), -step))} />
          <IconButton icon="right" label={view === "day" ? "Next day" : "Next week"} onClick={() => setAnchor(addDays(startOfDay(anchor), step))} />
          <Button size="sm" onClick={() => setAnchor(startOfDay(now))}>Today</Button>
        </div>
        <h1 class="range" aria-live="polite">{rangeTitle(days)}</h1>
        <span class="grow" />
        <Field ariaLabel="Search events" value={query} onInput={setQuery} placeholder="Search" icon="search" width={170} />
        <Segmented label="View" items={VIEWS} value={view} onChange={setView} />
        <PresenceStack peers={rs.peers} />
        <CollabStatusPill scope={scope} peers={rs.peers} status={rs.status} compact />
        <Button kind="primary" size="sm" icon="plus" disabled={readOnly} title={readOnly ? "You can see this schedule, but your role cannot change it" : undefined} onClick={() => setOpen({ mode: "new", draft: newDraft(now) })}>New event</Button>
      </header>

      {notice && (
        <div class="notice" role="alert">
          <ErrorNote error={notice} />
          <IconButton icon="x" label="Dismiss" onClick={() => setNotice(null)} />
        </div>
      )}

      {next.length > 0 && (
        <section class="next" aria-label="Up next">
          {next.map((e) => {
            const v = e.value;
            const status = statusOf(v, now);
            return (
              <article key={e.id} class={`card ${v.kind} ${status}`}>
                <button type="button" class="card-open" onClick={() => setOpen({ mode: "edit", id: e.id })}>
                  <span class="card-title"><Icon name={KIND_ICON[v.kind]} size={13} /><span class="t">{v.title}</span></span>
                  <span class="card-when">{dayWord(v.start, now)} · {rangeLabel(v.start, v.end, hour12)}</span>
                </button>
                <div class="card-foot">
                  {status === "live" ? <Pill kind="ok" dot>Live now</Pill>
                    : status === "soon" ? <Pill kind="warn">Starts in {Math.max(1, Math.ceil((v.start - now) / MINUTE))} min</Pill>
                    : <Pill>{KIND_LABEL[v.kind]}</Pill>}
                  <span class="grow" />
                  {v.link && status !== "upcoming" && <JoinLink link={v.link} primary={e.id === firstJoinable} />}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {view === "agenda" ? (
        <section class="agenda" aria-label="Agenda">
          {agenda.length === 0 && <p class="empty">{q ? `Nothing this week matches “${query.trim()}”.` : "Nothing is planned this week."}</p>}
          {agenda.map((g) => (
            <div key={g.day} class="agenda-day">
              <h2>{dayWord(g.day, now)}{startOfDay(now) === g.day || startOfDay(now) + DAY_MS === g.day ? ` · ${new Date(g.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}` : ""}</h2>
              <ul>
                {g.items.map((e) => {
                  const v = e.value;
                  const status = statusOf(v, now);
                  return (
                    <li key={e.id} class={`row ${v.kind} ${status}`}>
                      <button type="button" class="row-open" onClick={() => setOpen({ mode: "edit", id: e.id })}>
                        <span class="row-time">{rangeLabel(v.start, v.end, hour12)}</span>
                        <span class="row-title"><Icon name={KIND_ICON[v.kind]} size={13} /><span class="t">{v.title}</span></span>
                        <span class="row-who">{v.host.name}{v.attendees.length ? ` + ${v.attendees.length}` : ""}</span>
                      </button>
                      {status === "live" && <Pill kind="ok" dot>Live now</Pill>}
                      {v.link && status !== "past" && <JoinLink link={v.link} />}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ) : (
        <>
          {events.length === 0 && <p class="hint">{readOnly ? "Nothing is planned here yet." : "Nothing is planned here yet. Drag on a day to add the first event."}</p>}
          {events.length > 0 && q && shown.length === 0 && <p class="hint">No event matches “{query.trim()}”.</p>}
          <WeekGrid
            days={days}
            entries={shown}
            now={now}
            hour12={hour12}
            readOnly={readOnly}
            onOpen={(id) => setOpen({ mode: "edit", id })}
            onCreate={(span) => setOpen({ mode: "new", draft: newDraft(now, span) })}
            onChange={change}
          />
        </>
      )}

      {open?.mode === "new" && (
        <EventDialog
          mode="new" initial={open.draft} host={me} known={known} audience={audience} readOnly={false} hour12={hour12}
          onSave={async (value) => { await room.update(crypto.randomUUID(), value); }}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.mode === "edit" && editing && (
        <EventDialog
          key={editing.id}
          mode="edit" initial={draftOf(editing.value)} host={editing.value.host} known={known} audience={audience} readOnly={readOnly} hour12={hour12}
          onSave={async (value) => { await room.update(editing.id, value); }}
          onDelete={readOnly ? undefined : () => room.remove(editing.id)}
          onClose={() => setOpen(null)}
        />
      )}
    </main>
  );
}
