// Breakout groups (Labs, breakout.ts): the setup sheet that deals people to tables, the tables' bar while they are on,
// the strip that says what each table brought back, and the marks that keep each card's table on it.
import type { JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, IconButton, motionLevel, peerHue, peerInitials, Segmented } from "@mini/kit";
import { StripFold } from "./StripFold";
import { mini } from "@mini/sdk";
import {
  ADD_MINUTES, addTime, BREAKOUT_ID, BREAKOUT_MINUTES, backOrder, backText, breakoutLab, breakoutOf, breakoutOn, bringBack, cardTables, deal, fillOf, fillText,
  joinId, joinsOf, LIMITS, minutesText, movesBefore, namesText, newBreakout, peopleAt, seatsOf, seatText, startText, TABLE_COUNTS, wasId, withNote, withTopics,
  type Breakout, type BreakoutJoin, type BreakoutWas, type Joined, type Group, type TableFill, type TableView,
} from "./breakout";
import { focusLost } from "./keepFocus";
import type { Board, Entry, Item, Person } from "./model";
import { roomNow } from "./roomClock";
import "./breakout.css";


/** Creative's `labsBreakout` setting, followed live; off when Creative is not hosted. */
export function useBreakoutLab(): boolean {
  const [on, setOn] = useState(() => { try { return breakoutLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(breakoutLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The longest a timer may wait: a browser fires a longer one at once. */
const MAX_WAIT = 2 ** 31 - 1;

/** Whether the tables are on, drawn again only when they start or end: the bar's own clock ticks without the board. */
export function useBreakoutLive(b: Breakout | null): boolean {
  const [, tick] = useState(0);
  const now = roomNow();
  const live = breakoutOn(b, now);
  const next = b === null ? null : now < b.starts ? b.starts : now < b.ends ? b.ends : null;
  useEffect(() => {
    if (next === null) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(MAX_WAIT, Math.max(0, next - roomNow()) + 20));
    return () => clearTimeout(t);
  }, [next]);
  return live;
}

/** How long the coming back plays: every table's cards arrive within it, the last of them included. */
export const BACK_MS = 4200;
/** The pause between one table's cards and the next table's, and between two cards of one table. */
const TABLE_STEP_MS = 520;
const CARD_STEP_MS = 70;

/**
 * When this screen saw everyone come back: the tables were on and now are not. Null until then, and again once the
 * tables start. Tables already over when the board loaded are not news.
 */
export function useCameBack(live: boolean, ready: boolean): number | null {
  const [at, setAt] = useState<number | null>(null);
  const was = useRef<boolean | null>(null);
  useEffect(() => {
    if (!ready) { was.current = null; return; }
    const before = was.current;
    was.current = live;
    if (live) setAt(null);
    else if (before === true) setAt(roomNow());
  }, [live, ready]);
  return at;
}

/** A person's face, in their colour when they are here (`hue`), else in a colour of their own name. */
function Face({ person, hue, i }: { person: Person; hue: number | undefined; i?: number }) {
  const h = hue ?? hashHue(person.id);
  return (
    <span class="peer-chip bo-face" data-peer-hue={peerHue(h)} role="img" aria-label={person.name} title={person.name}
      style={i === undefined ? undefined : ({ "--bo-i": Math.min(i, 24) } as JSX.CSSProperties)}>
      <span aria-hidden="true">{peerInitials(person.name)}</span>
    </span>
  );
}
const hashHue = (id: string): number => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 8; };

/** At most this many faces at a table; the rest are "+N". */
const FACES = 5;
function Faces({ people, hueOf, dealt }: { people: readonly Person[]; hueOf: (id: string) => number | undefined; dealt?: boolean }) {
  const more = people.length - FACES;
  return (
    <span class="bo-faces">
      {people.slice(0, FACES).map((p, i) => <Face key={p.id} person={p} hue={hueOf(p.id)} i={dealt ? i : undefined} />)}
      {more > 0 && <span class="bo-more muted">+{more}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- setup

/**
 * The setup sheet: how many tables, whether the host floats between them, the deal (shuffled again on demand), how long,
 * the question for every table and whether each table starts from a card already on the board.
 */
export function BreakoutSetup({ people, me, hueOf, topics, onStart, onClose }: {
  people: readonly Person[]; me: Person; hueOf: (id: string) => number | undefined; topics: readonly string[];
  onStart: (groups: Group[], minutes: number, question: string) => void; onClose: () => void;
}) {
  const others = people.filter((p) => p.id !== me.id).length;
  const [count, setCount] = useState(() => Math.min(4, Math.max(2, Math.floor(others / 2) || 2)));
  // A host with enough people to fill the tables floats by default: they visit tables rather than sit at one.
  const [floating, setFloating] = useState(others >= 4);
  const [shuffles, setShuffles] = useState(0);
  const [minutes, setMinutes] = useState<number>(BREAKOUT_MINUTES[1]);
  const [question, setQuestion] = useState("");
  const [withCards, setWithCards] = useState(false);
  const groups = useMemo(() => {
    const dealt = deal(people, count, Math.random, floating ? me.id : null);
    return withCards ? withTopics(dealt, topics) : dealt;
  }, [people, count, floating, me.id, withCards, topics, shuffles]);
  const empty = groups.filter((g) => g.people.length === 0).length;
  const counts = TABLE_COUNTS.map((n) => ({ value: String(n), label: String(n) }));
  const times = BREAKOUT_MINUTES.map((n) => ({ value: String(n), label: `${n} min` }));
  const start = () => onStart(groups, minutes, question);
  return (
    <Dialog title="Breakout groups" sub="Split into small tables for a while, then come back together with what each table made." width={620} onClose={onClose}
      class="bo-setup"
      footer={<>
        <span class="grow" />
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" icon="users" onClick={start}>Start breakouts</Button>
      </>}>
      <div class="bo-setup-row">
        <span class="lbl">Tables</span>
        <Segmented label="How many tables" items={counts} value={String(count)} onChange={(v) => setCount(Number(v))} />
        <span class="grow" />
        <Button size="sm" kind="ghost" icon="refresh" onClick={() => setShuffles((n) => n + 1)}>Shuffle</Button>
      </div>
      <ul class="bo-deal" aria-label="Who sits where" key={shuffles}>
        {groups.map((g) => (
          <li key={g.id} class="bo-seat" style={{ "--bo": `var(--peer-${g.hue})` } as JSX.CSSProperties}>
            <span class="bo-seat-name"><span class="bo-dot" aria-hidden="true" />{g.name}</span>
            {g.people.length > 0
              ? <Faces people={g.people} hueOf={hueOf} dealt />
              : <span class="muted bo-seat-empty">Open for whoever arrives</span>}
            {g.topic && <span class="bo-seat-topic">{g.topic}</span>}
          </li>
        ))}
      </ul>
      {empty > 0 && others > 0 && <p class="muted bo-hint">People who arrive later pick a table themselves.</p>}
      <Checkbox checked={floating} onChange={setFloating} label="I'll float between the tables" sub="You sit at no table: you see every table and can visit one." />
      {topics.length > 0 && (
        <Checkbox checked={withCards} onChange={setWithCards} label="Each table starts from a card on the board" sub="The cards with the most votes are shared out, one to a table." />
      )}
      <div class="bo-setup-row">
        <span class="lbl">How long</span>
        <Segmented label="How long the tables run" items={times} value={String(minutes)} onChange={(v) => setMinutes(Number(v))} />
      </div>
      <Field label="A question for every table (optional)" value={question} onInput={(v) => setQuestion(v.slice(0, LIMITS.question))}
        placeholder="What would make this twice as good?" />
    </Dialog>
  );
}

// ---------------------------------------------------------------- the tables' bar

/** The time left as a clock: "7:42". */
function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
/** The time left in words, for the timer's label. */
function leftText(ms: number): string {
  if (!(ms > 0)) return "Time is up";
  if (ms <= 50_000) return `${Math.ceil(ms / 10_000) * 10} seconds left`;
  return `${minutesText(Math.ceil(ms / 60_000))} left`;
}

/** How many pips a table's row draws; more say nothing new. */
const PIPS = 12;

/**
 * The bar while the tables are on: where you sit and with whom, what your table starts from, the host's note, the clock,
 * and a row of every table that fills as people write. A host floating between tables visits one by pressing it (and
 * every table again by pressing it once more); someone who arrived after the deal picks a table to join.
 */
export function BreakoutBar({ b, seat, people, fills, me, view, canRun, hueOf, onView, onJoin, onAddTime, onNote, onBack }: {
  b: Breakout; seat: Group | null; people: ReadonlyMap<string, Person[]>; fills: ReadonlyMap<string, TableFill>; me: Person;
  view: TableView; canRun: boolean; hueOf: (id: string) => number | undefined;
  onView: (v: TableView) => void; onJoin: (group: string) => void; onAddTime: () => void; onNote: (text: string) => void; onBack: () => void;
}) {
  const [now, setNow] = useState(() => roomNow());
  useEffect(() => {
    const t = setInterval(() => setNow(roomNow()), 1000);
    return () => clearInterval(t);
  }, []);
  const ref = useRef<HTMLElement>(null);
  const total = b.ends - b.starts;
  const left = Math.max(0, b.ends - now);
  const share = total > 0 ? left / total : 0;
  const floating = seat === null && canRun;
  const picking = seat === null && !canRun;
  const viewed = view === "all" ? null : b.groups.find((g) => g.id === view) ?? null;
  const tint = seat ?? viewed;

  // The board takes the table's colour, and cards from before the tables are a little quieter: this is your table's.
  useLayoutEffect(() => {
    const main = ref.current?.closest<HTMLElement>("main");
    if (!main) return;
    main.dataset.boTable = view === "all" ? "all" : "one";
    if (tint) main.style.setProperty("--bo", `var(--peer-${tint.hue})`);
    else main.style.removeProperty("--bo");
    return () => { delete main.dataset.boTable; main.style.removeProperty("--bo"); };
  }, [view, tint]);

  // What the session hears: the tables starting (only when they started a moment ago), and each new note.
  const [said, setSaid] = useState("");
  const heard = useRef<{ note: number | null } | null>(null);
  useEffect(() => {
    const before = heard.current;
    heard.current = { note: b.note?.at ?? null };
    let text = "";
    if (before === null) {
      if (roomNow() - b.starts < 5000) text = startText(b, seat, seat ? people.get(seat.id) ?? [] : [], me.id, floating);
    } else if (b.note && b.note.at !== before.note) text = `Note to every table: ${b.note.text}`;
    if (!text) return;
    setSaid("");
    const t = setTimeout(() => setSaid(text), 0);
    return () => clearTimeout(t);
  }, [b.note?.at]);

  const [noting, setNoting] = useState<string | null>(null);
  // The note's field takes the keyboard once, as it opens: the bar is drawn again every second, and must not take it back
  // from someone on their way to Send. Sent or put away, the keyboard is on the button that opened it.
  const noteOpen = noting !== null;
  const noteBox = useRef<HTMLInputElement>(null);
  const hadNote = useRef(false);
  useLayoutEffect(() => {
    if (noteOpen) noteBox.current?.focus();
    else if (hadNote.current && focusLost()) ref.current?.querySelector<HTMLElement>(".bo-note-open")?.focus({ preventScroll: true });
    hadNote.current = noteOpen;
  }, [noteOpen]);
  // Folded to its first line on this screen; never while a table is still to be picked.
  const [away, setAway] = useState(false);
  const folded = away && !picking;
  const sendNote = (e: Event) => {
    e.preventDefault();
    if (noting?.trim()) onNote(noting);
    setNoting(null);
  };

  const seatPeople = seat ? people.get(seat.id) ?? [] : [];
  const words = seat ? seatText(seat, seatPeople, me.id)
    : floating ? (viewed ? `You're visiting ${viewed.name}.` : "You're floating between the tables.")
    : "Pick a table to join.";
  const topic = (seat ?? viewed)?.topic;

  return (
    <section ref={ref} class={`bo-bar${left <= 30_000 ? " last" : ""}`} aria-label="Breakout groups" style={tint ? ({ "--bo": `var(--peer-${tint.hue})` } as JSX.CSSProperties) : undefined}>
      <div class="bo-head">
        <span class="bo-badge"><span class="bo-dot" aria-hidden="true" />{seat ? seat.name : viewed ? viewed.name : floating ? "Every table" : "No table yet"}</span>
        <span class="bo-words">{words}</span>
        <span class="grow" />
        <span class="bo-clock" role="timer" aria-label={leftText(left)} title={leftText(left)}>{clockText(left)}</span>
        {canRun && <>
          <Button size="sm" kind="ghost" icon="plus" label={`Add ${minutesText(ADD_MINUTES)}`} onClick={onAddTime}>{`${ADD_MINUTES} min`}</Button>
          <Button size="sm" kind="ghost" icon="send" class="bo-note-open" expanded={noting !== null} onClick={() => setNoting(noting === null ? "" : null)}>Note</Button>
          <Button size="sm" icon="users" onClick={onBack}>Bring everyone back</Button>
        </>}
        {!picking && <StripFold what="the tables" folded={folded} onFold={setAway} />}
      </div>
      {!folded && (topic || b.question) && (
        <p class="bo-topic">
          {topic && <span><Icon name="note" size={12} /> Your table starts from <q>{topic}</q></span>}
          {b.question && <span><Icon name="info" size={12} /> {b.question}</span>}
        </p>
      )}
      {b.note && <p key={b.note.at} class="bo-note" role="note"><Icon name="send" size={12} /> {b.note.text}</p>}
      {noting !== null && (
        <form class="bo-note-form" onSubmit={sendNote}>
          <input class="inp" aria-label="Note to every table" value={noting} maxLength={LIMITS.note} placeholder="Two minutes left: pick your best one."
            ref={noteBox} onInput={(e) => setNoting((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setNoting(null); } }} />
          <Button size="sm" kind="primary" type="submit" disabled={!noting.trim()}>Send to every table</Button>
        </form>
      )}
      {!folded && <ul class="bo-tables" aria-label={picking ? "Pick a table" : "Tables"}>
        {floating && (
          <li class="bo-table every" data-viewed={view === "all" ? "" : undefined}>
            <button type="button" class="bo-tile" aria-pressed={view === "all"} onClick={() => onView("all")}>
              <span class="bo-name"><Icon name="grid" size={12} />Every table</span>
            </button>
          </li>
        )}
        {b.groups.map((g) => {
          const fill = fills.get(g.id);
          const n = fill?.cards ?? 0;
          const here = people.get(g.id) ?? [];
          const body = (
            <>
              <span class="bo-name"><span class="bo-dot" aria-hidden="true" />{g.name}{seat?.id === g.id && <span class="bo-you muted"> · you</span>}</span>
              {here.length > 0 ? <Faces people={here} hueOf={hueOf} /> : <span class="muted bo-open">Open</span>}
              <span class="bo-pips" aria-hidden="true">
                {Array.from({ length: Math.min(PIPS, n) }, (_, i) => <span key={i === Math.min(PIPS, n) - 1 ? `new-${n}` : i} class={`bo-pip${i === Math.min(PIPS, n) - 1 ? " new" : ""}`} />)}
              </span>
              <span class="bo-fill muted">{fillText(fill)}</span>
            </>
          );
          const label = `${g.name}: ${here.length ? namesText(here.map((p) => p.name)) : "nobody yet"}. ${fillText(fill)}.`;
          return (
            <li key={g.id} class="bo-table" style={{ "--bo": `var(--peer-${g.hue})` } as JSX.CSSProperties}
              data-here={seat?.id === g.id ? "" : undefined} data-viewed={view === g.id ? "" : undefined}>
              {floating ? (
                <button type="button" class="bo-tile" aria-pressed={view === g.id} aria-label={`Visit ${label}`} onClick={() => onView(view === g.id ? "all" : g.id)}>{body}</button>
              ) : picking ? (
                <button type="button" class="bo-tile" aria-label={`Join ${label}`} onClick={() => onJoin(g.id)}>{body}<span class="bo-join">Join</span></button>
              ) : (
                <div class="bo-tile" title={label}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>}
      <span class="bo-line" aria-hidden="true" style={{ "--bo-left": share.toFixed(4) } as JSX.CSSProperties} />
      <span class="sr-only" role="status">{said}</span>
    </section>
  );
}

// ---------------------------------------------------------------- coming back

/** What one table brought back: its people, how many cards, and its best card (most votes, else the first written). */
export interface Brought { group: Group; people: Person[]; fill: TableFill | undefined; best: string | null }

/**
 * The strip after everyone is back: one tile for each table with what it brought. Pressing a tile lights that table's
 * cards on the board. Closing it is this screen's own choice.
 */
export function BreakoutBack({ b, brought, fills, fresh, hueOf, onLight, onClose }: {
  b: Breakout; brought: readonly Brought[]; fills: ReadonlyMap<string, TableFill>; fresh: boolean;
  hueOf: (id: string) => number | undefined; onLight: (group: string) => void; onClose: () => void;
}) {
  const text = backText(b, fills);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setSaid(text), 0);
    return () => clearTimeout(t);
  }, []);
  return (
    <section class={`bo-back${fresh ? " fresh" : ""}`} aria-label="What the tables brought back">
      <div class="bo-head">
        <strong>Everyone's back</strong>
        <span class="muted">{text.replace(/^Everyone is back\. /, "")}</span>
        <span class="grow" />
        <IconButton icon="x" label="Close what the tables brought back" onClick={onClose} />
      </div>
      <ul class="bo-tables">
        {brought.map((t, i) => (
          <li key={t.group.id} class="bo-table" style={{ "--bo": `var(--peer-${t.group.hue})`, "--bo-t": i } as JSX.CSSProperties}>
            <button type="button" class="bo-tile" disabled={!t.fill?.cards} aria-label={`${t.group.name}: ${fillText(t.fill)}. Light its cards on the board.`} onClick={() => onLight(t.group.id)}>
              <span class="bo-name"><span class="bo-dot" aria-hidden="true" />{t.group.name}</span>
              {t.people.length > 0 && <Faces people={t.people} hueOf={hueOf} />}
              <span class="bo-fill muted">{fillText(t.fill)}</span>
              {t.best && <span class="bo-best">{t.best}</span>}
            </button>
          </li>
        ))}
      </ul>
      <span class="sr-only" role="status">{said}</span>
    </section>
  );
}

// ---------------------------------------------------------------- the marks on the cards

/**
 * Each card written at a table keeps the table's colour and name on it. When everyone has just come back (`arriving`),
 * the cards land one table after another; `lit` makes one table's cards glow for a moment. Drawn on the cards the lanes
 * already made, so the lanes need not know about tables; anything the lanes draw again is marked again.
 */
export function useTableMarks(lanes: RefObject<HTMLElement>, marks: ReadonlyMap<string, Group> | null, arriving: ReadonlyMap<string, { i: number; table: number }> | null, lit: { group: string; at: number } | null): void {
  const state = useRef({ marks, arriving, lit });
  state.current = { marks, arriving, lit };
  useLayoutEffect(() => {
    const root = lanes.current;
    if (!root) return;
    const apply = () => {
      const { marks: m, arriving: a, lit: l } = state.current;
      const motion = motionLevel() === "full";
      for (const el of root.querySelectorAll<HTMLElement>(".card[data-card]")) {
        const id = el.dataset.card;
        if (!id) continue;
        const g = m?.get(id);
        if (!g) {
          if (el.dataset.bo !== undefined) {
            delete el.dataset.bo; delete el.dataset.boName; delete el.dataset.boIn; delete el.dataset.boLit;
            el.style.removeProperty("--bo"); el.style.removeProperty("--bo-delay"); el.removeAttribute("aria-description");
          }
          continue;
        }
        if (el.dataset.bo !== g.id) {
          el.dataset.bo = g.id;
          el.dataset.boName = g.name;
          el.style.setProperty("--bo", `var(--peer-${g.hue})`);
          el.setAttribute("aria-description", `Written at the ${g.name} table`);
        }
        const arrive = motion ? a?.get(id) : undefined;
        if (arrive && el.dataset.boIn === undefined) {
          el.style.setProperty("--bo-delay", `${arrive.table * TABLE_STEP_MS + Math.min(arrive.i, 12) * CARD_STEP_MS}ms`);
          el.dataset.boIn = "";
        } else if (!arrive && el.dataset.boIn !== undefined) {
          delete el.dataset.boIn;
          el.style.removeProperty("--bo-delay");
        }
        const glow = l !== null && l.group === g.id ? String(l.at) : undefined;
        if (el.dataset.boLit !== glow) {
          if (glow === undefined) delete el.dataset.boLit;
          else el.dataset.boLit = glow;
        }
      }
    };
    apply();
    let frame = 0;
    const seen = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(apply); });
    seen.observe(root, { childList: true, subtree: true });
    return () => { seen.disconnect(); cancelAnimationFrame(frame); };
  });
  // When a table is lit, its first card comes into view.
  useEffect(() => {
    if (!lit) return;
    const first = lanes.current?.querySelector<HTMLElement>(`.card[data-bo="${CSS.escape(lit.group)}"]`);
    first?.scrollIntoView({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [lit?.at]);
}

// ---------------------------------------------------------------- the session's breakouts

const NO_JOINS: ReadonlyMap<string, Joined> = new Map();
const NO_PEOPLE: ReadonlyMap<string, Person[]> = new Map();
const NO_TABLES: ReadonlyMap<string, Group> = new Map();

/** The breakouts as this person reads them, from the whole room: which table they sit at, and which one their board shows. */
export interface BreakoutState {
  lab: boolean; b: Breakout | null; live: boolean; joins: ReadonlyMap<string, Joined>; seat: Group | null;
  people: ReadonlyMap<string, Person[]>; tables: ReadonlyMap<string, Group>; view: TableView; visit: (v: TableView) => void;
}

/**
 * Creative's breakouts for one session. While the tables are on, someone sitting at one sees the shared board and their
 * own table's new cards (`view` is their table); a host floating between the tables sees every table, or the one they
 * visit; anyone not yet at a table sees every table. Off, or once everyone is back, every card shows.
 */
export function useBreakout(entries: readonly Entry<Item>[], me: string): BreakoutState {
  const lab = useBreakoutLab();
  const b = useMemo(() => (lab ? breakoutOf(entries) : null), [lab, entries]);
  const live = useBreakoutLive(b);
  const joins = useMemo(() => (b ? joinsOf(entries) : NO_JOINS), [b, entries]);
  const seats = useMemo(() => (b ? seatsOf(b, joins) : null), [b, joins]);
  const people = useMemo(() => (b ? peopleAt(b, joins) : NO_PEOPLE), [b, joins]);
  const tables = useMemo(() => (b ? cardTables(entries, b, joins) : NO_TABLES), [b, entries, joins]);
  const [visited, setVisited] = useState<{ starts: number; view: TableView } | null>(null);
  const seat = live ? seats?.get(me) ?? null : null;
  const visit = (v: TableView) => setVisited(b ? { starts: b.starts, view: v } : null);
  const view: TableView = !live ? "all" : seat ? seat.id : visited && visited.starts === b?.starts ? visited.view : "all";
  return { lab, b, live, joins, seat, people, tables, view, visit };
}

/** How long after everyone came back the strip of what each table brought stays, unless closed sooner. */
const BACK_KEEP_MS = 2 * 60 * 60_000;
/** How long a table's cards glow when its tile is pressed. */
const LIT_MS = 2400;

/** One write to the room: the breakout itself, or a person's move to a table. */
export type BreakoutWrite = (id: string, value: Breakout | BreakoutJoin | BreakoutWas, failure: string) => void;
export const BREAKOUT_FAILED = "The breakout groups were not changed";
const JOIN_FAILED = "You were not moved to that table";

/** People here, as the setup deals them: everyone present, this person included. */
export interface Here { id: string; name: string; hue?: number }

/**
 * Everything breakouts draw in a session: the setup sheet (while `setup` is open), the tables' bar while they are on,
 * the strip of what each table brought once everyone is back, and the table marks on the cards.
 */
export function BreakoutHere({ bo, entries, board, here, me, canRun, ready, lanes, setup, onSetupClose, write }: {
  bo: BreakoutState; entries: readonly Entry<Item>[]; board: Board; here: readonly Here[]; me: Person; canRun: boolean; ready: boolean;
  lanes: RefObject<HTMLElement>; setup: boolean; onSetupClose: () => void; write: BreakoutWrite;
}) {
  const { b, live, tables } = bo;
  const hues = useMemo(() => new Map(here.map((p) => [p.id, p.hue] as const)), [here]);
  const hueOf = (id: string) => hues.get(id);
  const fills = useMemo(() => fillOf(tables, entries), [tables, entries]);
  const cameBack = useCameBack(live, ready);

  // Coming back: the tables' cards land one table after another, for as long as that takes.
  const [landing, setLanding] = useState(false);
  useEffect(() => {
    if (cameBack === null) { setLanding(false); return; }
    setLanding(true);
    const t = setTimeout(() => setLanding(false), BACK_MS);
    return () => clearTimeout(t);
  }, [cameBack]);
  const arriving = useMemo(() => (landing && b ? backOrder(entries, tables, b) : null), [landing, b, entries, tables]);

  const [lit, setLit] = useState<{ group: string; at: number } | null>(null);
  useEffect(() => {
    if (!lit) return;
    const t = setTimeout(() => setLit(null), LIT_MS);
    return () => clearTimeout(t);
  }, [lit]);

  const [closed, setClosed] = useState<number | null>(null);
  const backShown = b !== null && !live && b.ends <= roomNow() && roomNow() - b.ends < BACK_KEEP_MS && closed !== b.starts && fills.size > 0;
  useTableMarks(lanes, live || backShown ? tables : null, arriving, lit);

  // What each table brought: its best card is the one with the most votes, else the first it wrote.
  const brought = useMemo<Brought[]>(() => {
    if (!b || !backShown) return [];
    const views = board.lanes.flatMap((l) => l.cards);
    return b.groups.map((g) => {
      const mine = views.filter((c) => tables.get(c.id)?.id === g.id).sort((x, y) => y.votes - x.votes || x.card.at - y.card.at);
      return { group: g, people: bo.people.get(g.id) ?? [], fill: fills.get(g.id), best: mine[0]?.card.text ?? null };
    });
  }, [b, backShown, board, tables, bo.people, fills]);

  // The cards the setup can start tables from: the most voted first, cards nobody voted for left out.
  const topics = useMemo(() => board.lanes.flatMap((l) => l.cards).filter((c) => c.votes > 0)
    .sort((x, y) => y.votes - x.votes || x.card.at - y.card.at).slice(0, 8).map((c) => c.card.text), [board]);
  const people = useMemo(() => (here.some((p) => p.id === me.id) ? here : [{ id: me.id, name: me.name }, ...here]), [here, me.id, me.name]);

  const start = (groups: Group[], minutes: number, question: string) => {
    onSetupClose();
    write(BREAKOUT_ID, newBreakout(groups, minutes, me, roomNow(), question), BREAKOUT_FAILED);
  };
  const change = (next: (b: Breakout) => Breakout) => { if (b) write(BREAKOUT_ID, next(b), BREAKOUT_FAILED); };
  const join = (group: string) => {
    const at = roomNow(), was = b && movesBefore(b, bo.joins.get(me.id), me, at);
    if (was) write(wasId(me.id), was, JOIN_FAILED);
    write(joinId(me.id), { t: "bjoin", group, by: { id: me.id, name: me.name }, at }, JOIN_FAILED);
  };

  return (
    <>
      {setup && canRun && <BreakoutSetup people={people} me={me} hueOf={hueOf} topics={topics} onStart={start} onClose={onSetupClose} />}
      {live && b && (
        <BreakoutBar b={b} seat={bo.seat} people={bo.people} fills={fills} me={me} view={bo.view} canRun={canRun} hueOf={hueOf}
          onView={bo.visit} onJoin={join}
          onAddTime={() => change((x) => addTime(x, me, roomNow()))}
          onNote={(text) => change((x) => withNote(x, text, me, roomNow()))}
          onBack={() => change((x) => bringBack(x, me, roomNow()))} />
      )}
      {backShown && b && (
        <BreakoutBack key={b.starts} b={b} brought={brought} fills={fills} fresh={cameBack !== null} hueOf={hueOf}
          onLight={(group) => setLit({ group, at: roomNow() })} onClose={() => setClosed(b.starts)} />
      )}
    </>
  );
}
