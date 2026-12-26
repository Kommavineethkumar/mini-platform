// Decisions and actions: what every session in this workspace or project came to, in one place (Library.tsx draws it). Each card that
// says something came of a session is one row: what was decided, what there is to do, what was asked and what is to change.
//
// The sessions are read as the list reads them (waitingFor.ts): each room opened with presence off, so nobody is shown in it, and
// closed again; three at a time, the newest first, and never while the screen is out of sight. What was read stays in this view's
// memory alone, so coming back shows it at once; nothing of it is stored and nothing is told to anybody.
//
// What is private in a session is private here. A card is left out for as long as its own board would leave it out for this person: face
// down in a writing round, hidden by the host, written at another table, parked. A session that this person was asked to leave,
// or that takes nobody new, shows nothing. While votes are hidden there is no count and no order made from them. A card written with
// names off is nobody's: this file never asks which of those are this person's own.
//
// Pure but for `readSession`, which is handed the rooms.
import { saidBy, whensOf } from "./cardDays";
import { LIVE_KEY, livePhase, parseLiveState, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { actionId, type ActionItem } from "./actionItems";
import { agreementOf } from "./agree";
import { questionsOf } from "./answers";
import { breakoutOf, breakoutOn, cardTables, joinsOf, seatsOf, withoutOtherTables } from "./breakout";
import { askedOut, calmOf, mayJoin, withoutCalm } from "./calm";
import { doorSide } from "./door";
import { shortLinks } from "./CardWords";
import { standing, tasksOf, type BoardRead, type Standing, type TaskEntry } from "./cardTasks";
import type { CardTaskHere } from "./cardTaskItems";
import { boardOf, dateText, fold, isLabel, isTask, LABEL_TEXT, oneLine, roomOf, rulesOf, validItem, writerOf, type Card, type Entry, type Item, type Label, type Lane, type Listed, type Person, type SessionList } from "./model";
import { ticketsOf, withoutParked } from "./park";
import { ME } from "./rooms";
import { downOf, roundOf, roundOn, withoutDown } from "./round";
import { roomSettled } from "./trail";
import { guessOwner } from "./whoWhen";

/** What came of a session, one kind to a card: the first that fits, as the session's own line counts them (result.ts). */
export const OUTCOMES = ["decision", "action", "question", "change"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OUTCOME_ICON: Record<Outcome, string> = { decision: "check", action: "flag", question: "chat", change: "edit" };
export const OUTCOME_ONE: Record<Outcome, string> = { decision: "Decision", action: "Action", question: "Question", change: "Change" };
export const OUTCOME_MANY: Record<Outcome, string> = { decision: "Decisions", action: "Actions", question: "Questions", change: "Changes" };

/** One card that something came of. */
export interface Found {
  /** The session and the card, together the row's own key. */
  key: string; session: string; card: string;
  outcome: Outcome;
  text: string; label?: Label;
  /** How far a piece of work in a build session is: the name of its lane. */
  step?: string;
  /** Who wrote it, in words; empty for nobody. `by` is there only for a person who put their name to it. */
  writer: string; by?: Person;
  at: number;
  /** Votes, left out while they are hidden and when there are none. */
  votes?: number;
  /** Finished in the session itself: in a build session's Done, answered, or changed in Builder. */
  settled: boolean;
  /** Who does it and by when, as its action item says (Labs). */
  item?: Pick<ActionItem, "owner" | "due">;
  /** Its one task, made or on its way. */
  task?: CardTaskHere;
  /** The answers of a question, each on one line with who gave it. */
  answers: readonly string[];
  /** Who agreed on it together (Labs). */
  agreed?: readonly Person[];
}

/** What one session gave. `until`: something in it turns over then (a writing round ends), so it is read again. */
export interface FoundIn { session: string; items: readonly Found[]; cards: number; until?: number }

export const keyOf = (session: string, card: string): string => `${session}\n${card}`;

// ------------------------------------------------------------------ one session

/** The lanes of a finished piece of work: what is there is done. */
const DONE_LANES: ReadonlySet<string> = new Set(["done"]);
/** The lanes whose every card is work, beside a meeting's Actions. */
const WORK_LANES: ReadonlySet<string> = new Set(["todo", "doing", "done"]);

/** What a card came to, or null for one that only talks: an idea, a note, what works well. */
function outcomeOf(lane: Lane, card: Card, o: { asks: boolean; agreed: boolean; item: boolean }): Outcome | null {
  if (lane.id === "decided" || o.agreed) return "decision";
  if (o.asks) return "question";
  if (lane.id === "change") return "change";
  return isTask(lane, card) || o.item || WORK_LANES.has(lane.id) || card.label === "action" ? "action" : null;
}

export interface SessionIn {
  row: Pick<Listed, "session" | "kind">;
  entries: readonly (Entry<Item> & { seq?: number; at?: number })[];
  /** What the room keeps beside its cards: who hosts it, and whether it runs. */
  arrangement?: Readonly<Record<string, unknown>>;
  me: string; now: number;
  /** The Parking lot and Breakout groups (Labs) are on, so the board leaves out what they put away. */
  park?: boolean; tables?: boolean;
  /** Whether a session is on this list: an action it took up is shown there, and not twice. */
  listed?: (session: string) => boolean;
}

/** What came of one session, as this person's own board has it. */
export function foundIn({ row, entries, arrangement = {}, me, now, park = false, tables = false, listed = () => false }: SessionIn): FoundIn {
  const nothing: FoundIn = { session: row.session, items: [], cards: 0 };
  const live = parseLiveState(arrangement[LIVE_KEY]), host = live?.host.id ?? null, calm = calmOf(entries);
  if (host !== me && livePhase(live) === "live" && (askedOut(calm, me) || !mayJoin(calm, me, host))) return nothing;
  const round = roundOf(entries), group = tables ? breakoutOf(entries) : null, seated = breakoutOn(group, now) && group ? seatsOf(group, joinsOf(entries)).get(me) : undefined;
  let up = withoutCalm(withoutDown([...entries], downOf(entries, round, me, now)), calm) as Entry<Item>[];
  if (group && seated) up = withoutOtherTables(up, cardTables(up, group, joinsOf(entries)), seated.id);
  if (park) up = withoutParked(up, ticketsOf(up));
  const open = [...(roundOn(round, now) ? [round.ends] : []), ...(group && seated ? [group.ends] : [])];

  const hidden = rulesOf(up).hidden, board = boardOf(up, row.kind, me, !hidden), q = questionsOf(up, row.kind, me), { sealed } = agreementOf(up);
  const tasks = tasksOf(up as unknown as readonly TaskEntry[], now);
  const items = new Map(up.flatMap(({ id, value }) => (value.t === "todo" && id === actionId(value.card) ? [[value.card, value] as const] : [])));
  // Who and when a card has on the session's timeline, for one that is no action item.
  const whens = whensOf(up);
  const found: Found[] = [];
  for (const { lane, cards } of board.lanes) for (const { id, card, votes } of cards) {
    const text = card.text.trim(), agreed = sealed.get(id)?.with, item = items.get(id), dated = saidBy(whens.get(id));
    const outcome = text ? outcomeOf(lane, card, { asks: q.asks.has(id), agreed: !!agreed, item: !!item }) : null;
    if (!outcome || (card.taken && listed(card.taken.session))) continue;
    const task = tasks.get(id), settled = outcome === "question" ? q.answered.has(id) : DONE_LANES.has(lane.id) || !!card.changed;
    found.push({
      key: keyOf(row.session, id), session: row.session, card: id, outcome, text, at: card.at, settled, ...(outcome === "action" && WORK_LANES.has(lane.id) ? { step: lane.title } : {}),
      ...(isLabel(card.label) ? { label: card.label } : {}), writer: writerOf(card), ...(card.by ? { by: card.by } : {}),
      ...(votes > 0 && !hidden ? { votes } : {}), ...(item || dated ? { item: item ? { owner: item.owner, due: item.due } : dated } : {}), ...(task ? { task } : {}),
      answers: (q.answers.get(id) ?? []).map((a) => `${a.value.by.name}: ${oneLine(a.value.text)}`), ...(agreed?.length ? { agreed } : {}),
    });
  }
  // Each kind together, in the order of its lanes.
  const items_ = OUTCOMES.flatMap((o) => found.filter((f) => f.outcome === o));
  return { session: row.session, items: items_, cards: board.cards, ...(open.length ? { until: Math.min(...open) } : {}) };
}

/** A session whose host asks people to knock is looked at again after this long, for one who has not been let in. */
const DOOR_AGAIN_MS = 30_000;
/** How long a room may take to say what it holds. */
const SETTLE_MS = 4000;
/** Reads one session with presence off, so nobody sees this person in it. Null when it cannot be read now. */
export async function readSession(collab: Pick<MiniCollab, "room"> | undefined, scope: string, o: Omit<SessionIn, "entries" | "arrangement" | "me" | "now">): Promise<FoundIn | null> {
  let room: CollabRoom<Item, unknown> | null = null;
  try {
    room = (await collab?.room<Item, unknown>(roomOf(o.row.session), { validate: validItem, presenceMs: 0 })) ?? null;
    if (!room || room.scope.key !== scope) return null;
    await roomSettled(room as never, SETTLE_MS);
    if (room.status === "loading" || room.status === "closed" || room.status === "access-removed" || room.capabilities?.canRead === false) return null;
    const entries = room.entries();
    // Offline a session can look empty because it was never read here.
    if (entries.length === 0 && room.status !== "live") return null;
    const me = (room.scope.self ?? ME).id, now = Date.now();
    // Its host asks people to knock, and this person is not in: nothing of it is told before they are, as at its door.
    if (doorSide(me, null, null, (room.presence?.() ?? []) as Parameters<typeof doorSide>[3], now).kind === "outside") return { session: o.row.session, items: [], cards: 0, until: now + DOOR_AGAIN_MS };
    return foundIn({ ...o, entries: [...entries], arrangement: room.arrangement(), me, now });
  } catch { return null; } finally { room?.close(); }
}

/** The sessions in the order they are read and shown: the ones on now, then what was, the newest first. One that is still to come is last: it may hold cards already. */
export const readingOrder = (list: SessionList): Listed[] => [...list.now, ...list.earlier, ...list.next];

// ------------------------------------------------------------------ with the Board

/** A row as it stands: what its session says, and the Board where it has a task there. */
export interface Row extends Found {
  /** Where its task stands; absent without one, and for one that was deleted on the Board. */
  stand?: Standing;
  /** Finished, here or on the Board. */
  done: boolean;
  /** Something is left to do or to answer. */
  open: boolean;
  /** Who has it: on the Board, else by its action item. */
  holder?: string;
  /** Who is to do it by the card's own words ("Priya to send…", "I'll…"), while nobody has it yet. */
  named?: string;
  due?: string;
}

/** `people`: everyone these sessions name, for whom a card's words may mean. */
export function rowOf(f: Found, read: BoardRead | null, people: readonly Person[] = []): Row {
  const stand = f.task?.state === "made" ? standing(read, f.task.task) : undefined;
  const { task, ...rest } = f, gone = stand?.is === "gone", known = stand?.is === "known" ? stand.state : null;
  const done = known ? known.done || (f.outcome === "question" && f.settled) : f.settled;
  const holder = known ? known.holder : f.item?.owner?.name, due = (known ? known.due : f.item?.due) ?? undefined;
  const has = task && !gone, named = !holder && (f.outcome === "action" || f.outcome === "change") ? guessOwner(f.text, people, f.by)?.name : undefined;
  return { ...rest, ...(has ? { task, ...(stand ? { stand } : {}) } : {}), done, open: !done && !(f.outcome === "decision" && !has && !f.item), ...(holder ? { holder } : {}), ...(named ? { named } : {}), ...(due ? { due } : {}) };
}

/** Everyone these cards name as a person: who wrote them, and who their action items are for. */
export function namedIn(found: readonly Found[]): Person[] {
  const out = new Map<string, Person>();
  for (const f of found) for (const p of [f.by, f.item?.owner]) if (p && !out.has(p.id)) out.set(p.id, p);
  return [...out.values()];
}

/** The tasks the Board is asked about. */
export const boardTasks = (found: Iterable<Found>): string[] => [...new Set([...found].flatMap((f) => (f.task?.state === "made" ? [f.task.task] : [])))];

// ------------------------------------------------------------------ looking for something

export const TIMES = ["any", "week", "month", "quarter"] as const;
export type Time = (typeof TIMES)[number];
export const TIME_TEXT: Record<Time, string> = { any: "Any time", week: "Last 7 days", month: "Last 30 days", quarter: "Last 90 days" };
const TIME_DAYS: Record<Time, number> = { any: 0, week: 7, month: 30, quarter: 90 };
export const STATES = ["all", "open", "done"] as const;
export type State = (typeof STATES)[number];
export const STATE_TEXT: Record<State, string> = { all: "Open and done", open: "Still open", done: "Done" };
export const GROUPS = ["session", "person", "outcome"] as const;
export type GroupBy = (typeof GROUPS)[number];
export const GROUP_TEXT: Record<GroupBy, string> = { session: "By session", person: "By person", outcome: "By type" };

export interface Look { words: string; outcome: Outcome | null; person: string | null; time: Time; state: State }
export const EVERYTHING: Look = { words: "", outcome: null, person: null, time: "any", state: "all" };
/** Whether anything narrows the rows. */
export const looking = (l: Look): boolean => l.words.trim() !== "" || l.outcome !== null || narrowed(l) > 0;
/** How many of the three choices beside the search are on. */
export const narrowed = (l: Look): number => Number(l.person !== null) + Number(l.time !== "any") + Number(l.state !== "all");

/** People go by their name here: the Board and a session may know one person by two ids. */
const nameKey = (name: string): string => fold(name);
/** Whose a row is: who has it, else whom it names, else who wrote it under their name; empty for nobody. */
export const whose = (r: Row): string => r.holder ?? r.named ?? r.by?.name ?? "";
/** Everyone a row is about: who wrote it, who has it, whom it names. The writer of a card written with names off is not said. */
const peopleIn = (r: Row): string[] => [r.by?.name, r.holder, r.named].filter((n): n is string => !!n);

/** The people to choose from, each once with how many rows are about them, the most first. */
export function peopleOf(rows: readonly Row[]): { key: string; name: string; n: number }[] {
  const out = new Map<string, { key: string; name: string; n: number }>();
  for (const r of rows) for (const [key, name] of new Map(peopleIn(r).map((n) => [nameKey(n), n]))) {
    const p = out.get(key);
    if (p) p.n++; else out.set(key, { key, name, n: 1 });
  }
  return [...out.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

const haystacks = new WeakMap<Row, string>();
/** The rows that match, in the order given. `titles`: each session's title, which the words may name too. */
export function lookFor(rows: readonly Row[], l: Look, titles: ReadonlyMap<string, string>, now: number): Row[] {
  const words = fold(l.words).split(" ").filter(Boolean), since = l.time === "any" ? 0 : now - TIME_DAYS[l.time] * 86_400_000;
  return rows.filter((r) => {
    if (l.outcome && r.outcome !== l.outcome) return false;
    if (l.state !== "all" && !(l.state === "open" ? r.open : r.done)) return false;
    if (r.at < since) return false;
    if (l.person !== null && !peopleIn(r).some((n) => nameKey(n) === l.person)) return false;
    if (words.length === 0) return true;
    let hay = haystacks.get(r);
    if (hay === undefined) { hay = fold([r.text, ...r.answers, ...peopleIn(r), r.label ? LABEL_TEXT[r.label] : "", titles.get(r.session) ?? ""].join(" ")); haystacks.set(r, hay); }
    return words.every((w) => (hay as string).includes(w));
  });
}

export interface Tally { all: number; open: number; done: number; sessions: number }
/** How many of each kind, for the numbers at the top. */
export function tallyOf(rows: readonly Row[]): Record<Outcome, Tally> {
  const out = Object.fromEntries(OUTCOMES.map((o) => [o, { all: 0, open: 0, done: 0, sessions: 0 }])) as Record<Outcome, Tally>, seen = new Set<string>();
  for (const r of rows) {
    const t = out[r.outcome], at = `${r.outcome}\n${r.session}`;
    t.all++; if (r.open) t.open++; if (r.done) t.done++;
    if (!seen.has(at)) { seen.add(at); t.sessions++; }
  }
  return out;
}
const n = (many: number, one: string, more: string): string => `${many} ${many === 1 ? one : more}`;
/** The quiet line under a number. */
export function tallyText(o: Outcome, t: Tally): string {
  if (t.all === 0) return "None here";
  if (o === "decision") return `in ${n(t.sessions, "session", "sessions")}`;
  if (o === "question") return t.open === 0 ? "All answered" : `${t.open} not answered yet`;
  return t.open === 0 ? "All done" : t.done === 0 ? `${t.open} still open` : `${t.open} still open, ${t.done} done`;
}

export interface RowGroup { key: string; title: string; rows: Row[]; session?: Listed; outcome?: Outcome }
/** The rows in groups. `order`: the sessions as they are read. */
export function groupRows(rows: readonly Row[], by: GroupBy, order: readonly Listed[]): RowGroup[] {
  if (by === "outcome") return OUTCOMES.flatMap((o) => { const of = rows.filter((r) => r.outcome === o); return of.length ? [{ key: o, title: OUTCOME_MANY[o], outcome: o, rows: of }] : []; });
  const groups = new Map<string, Row[]>(), put = (key: string, r: Row) => { const g = groups.get(key); if (g) g.push(r); else groups.set(key, [r]); };
  if (by === "session") {
    for (const r of rows) put(r.session, r);
    return order.flatMap((s) => { const of = groups.get(s.session); return of ? [{ key: s.session, title: s.title, session: s, rows: of }] : []; });
  }
  const names = new Map<string, string>();
  for (const r of rows) { const name = whose(r), key = nameKey(name); if (!names.has(key)) names.set(key, name); put(key, r); }
  return [...groups].map(([key, of]) => ({ key: `p:${key}`, title: names.get(key) || NO_NAME, rows: of }))
    .sort((a, b) => Number(a.key === "p:") - Number(b.key === "p:") || b.rows.length - a.rows.length || a.title.localeCompare(b.title));
}
/** The group of what nobody has and nobody put their name to. */
export const NO_NAME = "Nobody by name";

// ------------------------------------------------------------------ words

/** "Today", "Yesterday", "Wed, Dec 24", with the year once it is another one. */
export function dayText(at: number, now: number, locale?: string): string {
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === -1) return "Yesterday";
  if (days === 1) return "Tomorrow";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return dateText(at, sameYear ? { weekday: "short", month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }, locale);
}
export const sessionAt = (s: Pick<Listed, "starts" | "at">): number => s.starts ?? s.at;

/**
 * The rows as a list to paste, session by session: a box for what is to be done, ticked once it is, with who has it. As in every copy
 * of a session, who wrote a card is not in it, and neither are votes; an answer says who gave it.
 */
export function copyWords(rows: readonly Row[], order: readonly Listed[], place: string, now: number, locale?: string): string {
  const line = (r: Row): string => {
    const words = shortLinksKept(r.text), who = !r.done && r.holder ? ` (${[r.holder, r.stand?.is === "known" ? r.stand.state.column : ""].filter(Boolean).join(", ")})` : "";
    const work = r.outcome === "action" || r.outcome === "change" || !!r.task;
    const what = r.outcome === "action" ? "" : `${OUTCOME_ONE[r.outcome]}: `;
    return [`- ${work ? (r.done ? "[x] " : "[ ] ") : ""}${what}${words}${work ? who : ""}`, ...r.answers.map((a) => `  - ${a}`)].join("\n");
  };
  const parts = groupRows(rows, "session", order).map((g) => `## ${oneLine(g.title)}\n${g.session ? `${dayDate(sessionAt(g.session), locale)}\n` : ""}\n${g.rows.map(line).join("\n")}`);
  return `# Decisions and actions${place ? ` ${place}` : ""}\n${dayDate(now, locale)}\n\n${parts.join("\n\n")}\n`;
}
const dayDate = (at: number, locale?: string): string => dateText(at, { day: "numeric", month: "long", year: "numeric" }, locale);
/** A copy keeps whole addresses, on one line. */
const shortLinksKept = (text: string): string => text.replace(/\s+/g, " ").trim();
/** A card's words as its row shows them. */
export const rowWords = (text: string): string => shortLinks(text).replace(/\s*\n\s*/g, " · ").trim();
