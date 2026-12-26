// Sessions for Mini's Agent: finding them, reading what one came to, starting one, adding cards, and moving or labelling a card.
//
// Off until the person turns it on (`AGENT_KEY`, in Creative's settings), because what the Agent reads goes to the model that
// answers. Only Mini's own Agent is let in: never another app, a command line or an agent from outside. Only a personal workspace is
// covered, whose rooms are kept on this device, where the worker reads and writes them. A shared session is refused in words, never
// answered as if there were none.
//
// The Agent is told less than the person sees. A card that lies face down in a writing round or at a breakout table is counted and not
// read, one that the host hid or that is parked is not there, votes are left out while they are hidden, and no name is ever given
// (`readable`, boardPicture.ts).
//
// Every change goes the way of the widget's box (box.ts), so a session that is open shows it at once, and its answer says how to take it
// back. Taking back leaves what was changed since.
import { isStill, leftAs } from "@mini/sdk/undo";
import type { WorkerCtx } from "@mini/sdk/worker";
import { agreementOf } from "./agree";
import { questionsOf } from "./answers";
import { readable, type Readable } from "./boardPicture";
import { get, listed, roomPrefix, write, type BoxWrite } from "./box";
import { findGroups } from "./clusters";
import { kindFromWords } from "./kindFromWords";
import { lanesIn } from "./laneItems";
import { defaultTitle, fold, isKind, itemProblem, KINDS, LABELS, LIMITS, listSessions, newSessionId, roomOf, SESSION_ID, SESSIONS_ROOM, type Board, type Card, type Entry, type Item, type Kind, type Label, type Lane, type Listed, type Person, type SessionInfo } from "./model";
import { DONE_LANES, OUTCOMES, outcomeOf, WORK_LANES, type Outcome } from "./outcomeKinds";
import { resultOf } from "./result";
import { readShelf, SHELF_ROOM, type Shelf } from "./shelf";
import { NO_STACKS } from "./stacks";

export const AGENT_APP = "dev.mini.agent";
/** The switch, off by default. The same key and title are in manifest.json (a test holds them together). */
export const AGENT_KEY = "agentSessions";
export const AGENT_TITLE = "Let Mini's Agent work with my sessions";
export const TURN_ON = `Creative keeps sessions to the person until they allow this. They can turn on “${AGENT_TITLE}” in Creative's settings, then ask again.`;
export const NOT_YOU = "Only the person, and Mini's own Agent once they allow it, can look into their sessions.";
export const SHARED = "The sessions here are shared with other people, and the Agent only reaches sessions in a personal workspace, on this device. Open Creative to look at them or add to them.";

const ME: Person = { id: "me", name: "You" };
const MOST = { sessions: 300, entries: 1000, cards: 20, found: 20, read: 100, outcomes: 100, across: 40 } as const;
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const invalid = (message: string) => fail("invalid_input", message);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const given = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});

/** Who may: the person, Creative itself, and Mini's Agent once the person turned the switch on, in a personal workspace. */
export function letIn({ actor, context, settings }: Pick<WorkerCtx, "actor" | "context" | "settings">, task?: string): void {
  const agent = (actor.kind === "agent" || actor.kind === "app") && actor.appId === AGENT_APP;
  const person = !task && (actor.kind === "user" || (actor.kind === "app" && actor.appId === "dev.mini.creative"));
  if (!agent && !person) throw fail("forbidden", NOT_YOU);
  if (agent && settings?.[AGENT_KEY] !== true) throw fail("forbidden", TURN_ON);
  if (context.account) throw fail("conflict", SHARED);
}

/** Who may read personal session titles and summaries for Canvas live cards: only the person, Creative, or Canvas itself (never an agent or run). */
export function letInSessionCards({ actor, context }: Pick<WorkerCtx, "actor" | "context">, task?: string): void {
  const allowed = !task && (actor.kind === "user" || (actor.kind === "app" && (actor.appId === "dev.mini.creative" || actor.appId === "dev.mini.canvas")));
  if (!allowed) throw fail("forbidden", "Only the person, Creative, or Canvas can read session titles for live cards.");
  if (context.account) throw fail("conflict", SHARED);
}

async function entriesOf<T>(ctx: WorkerCtx, room: string, limit: number): Promise<{ entries: Entry<T>[]; whole: boolean }> {
  const prefix = `${roomPrefix(room)}/e/`;
  const rows = (await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit }))?.entries ?? [];
  return { whole: rows.length < limit, entries: rows.flatMap(({ key, value }) => (isRecord(value) && value.tomb !== true && value.value ? [{ id: key.slice(prefix.length), value: value.value as T }] : [])) };
}
const itemsOf = async (ctx: WorkerCtx, session: string): Promise<{ entries: Entry<Item>[]; whole: boolean }> => {
  const { entries, whole } = await entriesOf<Item>(ctx, roomOf(session), MOST.entries);
  return { whole, entries: entries.filter((e) => itemProblem(e.value) === null) };
};

interface Place { row: Listed; state: "on now" | "coming up" | "earlier" }
async function allSessions(ctx: WorkerCtx, now: number): Promise<{ places: Place[]; shelf: Shelf }> {
  const [list, shelf] = await Promise.all([entriesOf<SessionInfo>(ctx, SESSIONS_ROOM, MOST.sessions), entriesOf<unknown>(ctx, SHELF_ROOM, MOST.entries)]);
  const { now: on, next, earlier } = listSessions(list.entries, now);
  const as = (state: Place["state"]) => (row: Listed): Place => ({ row, state });
  return { places: [...on.map(as("on now")), ...next.map(as("coming up")), ...earlier.map(as("earlier"))], shelf: readShelf(shelf.entries) };
}

/** A session by its id, or by its title when only one has it. */
async function sessionNamed(ctx: WorkerCtx, asked: unknown, now: number): Promise<Place & { shelf: Shelf }> {
  const name = typeof asked === "string" ? asked.trim() : "";
  if (!name) throw invalid("Say which session: its id from creative.sessions.find.v1, or its title.");
  const { places, shelf } = await allSessions(ctx, now), same = places.filter((p) => p.row.session === name);
  const found = same.length ? same : places.filter((p) => fold(p.row.title) === fold(name));
  const [one] = found;
  if (!one) throw fail("not_found", `There is no session “${name}” here. creative.sessions.find.v1 lists them.`);
  if (found.length > 1) throw invalid(`${found.length} sessions are called “${one.row.title}”. Use the id of one: ${found.slice(0, 5).map((p) => p.row.session).join(", ")}.`);
  return { ...one, shelf };
}

const day = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const upTo = (v: unknown, usual: number, most: number): number => (typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.min(Math.floor(v), most) : usual);
const link = (session: string) => ({ app: "dev.mini.creative", view: "main", params: { session } });

export interface FoundSession { id: string; title: string; kind: Kind; state: Place["state"]; date: string; starts?: string; ends?: string; group?: string; archived?: true; cameTo?: string }
const said = ({ row, state }: Place, shelf: Shelf, cameTo?: string): FoundSession => ({
  id: row.session, title: row.title, kind: row.kind, state, date: day(row.starts ?? row.at),
  ...(row.starts !== undefined && row.ends !== undefined ? { starts: new Date(row.starts).toISOString(), ends: new Date(row.ends).toISOString() } : {}),
  ...(shelf.groupOf.get(row.session) ? { group: shelf.groupOf.get(row.session)?.name } : {}), ...(shelf.archived.has(row.session) ? { archived: true as const } : {}), ...(cameTo ? { cameTo } : {}),
});
/** What a session came to, in the words of its row. While cards lie face down it only says so. */
const cameTo = (r: Readable, kind: Kind): string => (Number.isFinite(r.until) ? "Cards lie face down now" : resultOf(r.entries, kind, "") ?? "No cards yet");

export async function findSessions(ctx: WorkerCtx, input: unknown, now: number) {
  const { query, kind, since, limit } = given(input), words = fold(typeof query === "string" ? query : "").split(" ").filter(Boolean);
  if (kind !== undefined && !isKind(kind)) throw invalid(`Choose a kind: ${KINDS.join(", ")}.`);
  const from = sinceOf(since), { places, shelf } = await allSessions(ctx, now);
  const fits = places.filter(({ row }) => (kind === undefined || row.kind === kind) && (from === null || (row.starts ?? row.at) >= from)
    && words.every((w) => fold(`${row.title} ${shelf.groupOf.get(row.session)?.name ?? ""}`).includes(w)));
  const most = upTo(limit, 10, MOST.found), sessions: FoundSession[] = [];
  for (const p of fits.slice(0, most)) { const { entries, whole } = await itemsOf(ctx, p.row.session); sessions.push(said(p, shelf, whole ? cameTo(readable(entries, p.row.kind, now), p.row.kind) : undefined)); }
  return { sessions, ...(fits.length > most ? { more: fits.length - most } : {}), private: true };
}
function sinceOf(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const at = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`).getTime() : NaN;
  if (Number.isNaN(at)) throw invalid("Write the day as YYYY-MM-DD.");
  return at;
}

export async function readOne(ctx: WorkerCtx, input: unknown, now: number) {
  const place = await sessionNamed(ctx, given(input).session, now), { row } = place;
  const { entries, whole } = await itemsOf(ctx, row.session), r = readable(entries, row.kind, now), q = questionsOf(r.entries, row.kind, "");
  let down = 0, left: number = MOST.read;
  const lanes = r.board.lanes.map(({ lane, cards }) => {
    const open = cards.filter((c) => { if (r.isDown(c)) { down++; return false; } return true; }), shown = open.slice(0, Math.max(0, left));
    left -= shown.length;
    return {
      id: lane.id, title: lane.title, count: open.length,
      cards: shown.map((c) => ({
        id: c.id, text: c.card.text, ...(c.card.label ? { label: c.card.label } : {}), ...(!r.hidden && c.votes > 0 ? { votes: c.votes } : {}),
        ...(q.answers.get(c.id)?.length ? { answers: (q.answers.get(c.id) ?? []).map((a) => a.value.text) } : {}),
      })),
    };
  });
  return {
    session: said(place, place.shelf, whole ? cameTo(r, row.kind) : undefined), lanes, ...(down ? { faceDown: down } : {}), ...(r.hidden ? { votesHidden: true } : {}),
    ...(left <= 0 || !whole ? { incomplete: true } : {}), open: link(row.session), private: true,
  };
}

export interface CameOut { session: string; title: string; card: string; what: Outcome; text: string; open: boolean; step?: string; date: string }
/** What came of sessions, by the rule of Decisions and actions (outcomeKinds.ts), the newest session first. */
export async function cameOut(ctx: WorkerCtx, input: unknown, now: number) {
  const { what, open, since, session, limit } = given(input);
  if (what !== undefined && !(OUTCOMES as readonly unknown[]).includes(what)) throw invalid(`Choose what to list: ${OUTCOMES.join(", ")}.`);
  const from = sinceOf(since), one = session === undefined ? null : await sessionNamed(ctx, session, now);
  const places = one ? [one] : (await allSessions(ctx, now)).places.filter((p) => p.state !== "coming up" && (from === null || (p.row.starts ?? p.row.at) >= from));
  const most = upTo(limit, 30, MOST.outcomes), items: CameOut[] = [];
  let total = 0, partly = places.length > MOST.across;
  for (const { row } of places.slice(0, MOST.across)) {
    const { entries, whole } = await itemsOf(ctx, row.session);
    if (!whole) partly = true;
    const r = readable(entries, row.kind, now), q = questionsOf(r.entries, row.kind, ""), { sealed } = agreementOf(r.entries);
    const todo = new Set(r.entries.flatMap(({ value }) => (value.t === "todo" ? [value.card] : [])));
    for (const { lane, cards } of r.board.lanes) for (const c of cards) {
      const text = c.card.text.trim();
      if (!text || r.isDown(c) || (c.card.taken && places.some((p) => p.row.session === c.card.taken?.session))) continue;
      const is = outcomeOf(lane, c.card, { asks: q.asks.has(c.id), agreed: sealed.has(c.id), item: todo.has(c.id) });
      if (!is || (what !== undefined && is !== what)) continue;
      const still = is !== "decision" && !(is === "question" ? q.answered.has(c.id) : DONE_LANES.has(lane.id) || !!c.card.changed);
      if (typeof open === "boolean" && still !== open) continue;
      total++;
      if (items.length < most) items.push({ session: row.session, title: row.title, card: c.id, what: is, text, open: still, ...(is === "action" && WORK_LANES.has(lane.id) ? { step: lane.title } : {}), date: day(row.starts ?? row.at) });
    }
  }
  return { items, ...(total > items.length ? { more: total - items.length } : {}), ...(partly ? { incomplete: true } : {}), private: true };
}

// ---------------------------------------------------------------- changing something

interface NewCard { text: string; lane: string; label?: Label }
const laneNamed = (lanes: readonly Lane[], asked: unknown): Lane => {
  const [first] = lanes, name = typeof asked === "string" ? fold(asked) : "";
  const lane = asked === undefined || asked === "" ? first : lanes.find((l) => l.id === asked) ?? lanes.find((l) => fold(l.title) === name);
  if (!lane) throw invalid(`There is no lane “${String(asked)}”. The lanes are ${lanes.map((l) => l.title).join(", ")}.`);
  return lane;
};
const labelNamed = (v: unknown): Label | undefined => {
  if (v === undefined || v === "" || v === "none") return undefined;
  if (!(LABELS as readonly unknown[]).includes(v)) throw invalid(`Choose a label: ${LABELS.join(", ")}, or none.`);
  return v as Label;
};
function cardsGiven(v: unknown, lanes: readonly Lane[]): NewCard[] {
  if (!Array.isArray(v)) throw invalid("Give the cards as a list, each with its text.");
  if (v.length > MOST.cards) throw invalid(`Add at most ${MOST.cards} cards at a time.`);
  return v.map((c, i) => {
    const { text, lane, label } = given(c), words = typeof text === "string" ? text.trim() : "";
    if (!words) throw invalid(`Card ${i + 1} has no words.`);
    if (words.length > LIMITS.text) throw invalid(`Keep each card under ${LIMITS.text} characters. Card ${i + 1} is longer.`);
    const as = labelNamed(label);
    return { text: words, lane: laneNamed(lanes, lane).id, ...(as ? { label: as } : {}) };
  });
}
/** The id says that the Agent wrote it: `takeBack` takes no other card away. */
const AGENT_CARD = /^g[a-z0-9]{8,30}$/;
const cardWrites = (session: string, cards: readonly NewCard[], now: number, random: () => number): BoxWrite[] => cards.map((c, i) => ({
  room: roomOf(session), id: `g${now.toString(36)}${i.toString(36)}${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`,
  value: { t: "card", text: c.text, lane: c.lane, by: ME, at: now + i, ...(c.label ? { label: c.label } : {}) } satisfies Card,
}));
const textsOf = (writes: readonly BoxWrite[]): Record<string, unknown> => leftAs(Object.fromEntries(writes.map((w) => [w.id, (w.value as Card).text])));
const cardsText = (n: number): string => (n === 1 ? "1 card" : `${n} cards`);

export async function startSession(ctx: WorkerCtx, input: unknown, now: number, random: () => number) {
  const { title, kind, cards } = given(input), named = (typeof title === "string" ? title : "").replace(/\s+/g, " ").trim();
  if (named.length > LIMITS.title) throw invalid(`Keep the title under ${LIMITS.title} characters.`);
  if (kind !== undefined && !isKind(kind)) throw invalid(`Choose a kind: ${KINDS.join(", ")}.`);
  const as: Kind = (kind as Kind | undefined) ?? kindFromWords(named) ?? "brainstorm", session = newSessionId(now, random()), call = named || defaultTitle(as, now);
  const writes = cards === undefined ? [] : cardWrites(session, cardsGiven(cards, lanesIn([], as)), now, random);
  await write(ctx, [{ room: SESSIONS_ROOM, id: session, value: { title: call, kind: as, by: ME, at: now } }, ...writes], now);
  return {
    session: { id: session, title: call, kind: as }, cards: writes.map((w) => ({ id: w.id, text: (w.value as Card).text })), open: link(session),
    undo: { action: "creative.cards.undo.v1", input: { session, cards: textsOf(writes), started: call }, title: "Take the session off the list again" },
  };
}

export async function addCards(ctx: WorkerCtx, input: unknown, now: number, random: () => number) {
  const { row } = await sessionNamed(ctx, given(input).session, now), { entries } = await itemsOf(ctx, row.session);
  const lanes = lanesIn(entries, row.kind), cards = cardsGiven(given(input).cards, lanes);
  if (!cards.length) throw invalid("Give at least one card.");
  const writes = cardWrites(row.session, cards, now, random);
  await write(ctx, writes, now);
  return {
    cards: writes.map((w, i) => ({ id: w.id, text: (w.value as Card).text, lane: lanes.find((l) => l.id === cards[i]?.lane)?.title })), session: { id: row.session, title: row.title }, open: link(row.session),
    undo: { action: "creative.cards.undo.v1", input: { session: row.session, cards: textsOf(writes) }, title: `Take the ${cardsText(writes.length)} off again` },
  };
}

/** Takes away cards that the Agent added, and the session that it started, when nothing happened to them since. All of it or nothing. */
export async function takeBack(ctx: WorkerCtx, input: unknown, now: number) {
  const { session, cards, started } = given(input), left = given(cards), ids = Object.keys(left);
  if (typeof session !== "string" || !SESSION_ID.test(session) || !ids.every((id) => AGENT_CARD.test(id)) || (!ids.length && typeof started !== "string")) throw invalid("This cannot be taken back from here.");
  const { entries } = await entriesOf<Item>(ctx, roomOf(session), MOST.entries), there = new Map(entries.map((e) => [e.id, e.value]));
  const mine = ids.filter((id) => there.has(id)), since = (what: string) => fail("conflict", `${what} since, so nothing was taken off. Change it in Creative.`);
  for (const id of mine) if (!isStill({ [id]: left[id] }, { [id]: (there.get(id) as Card).text })) throw since("A card was changed");
  const others = entries.filter((e) => !mine.includes(e.id));
  if (others.some((e) => mine.includes((e.value as { card?: string }).card ?? ""))) throw since("A card got votes, answers or a task");
  const own = typeof started === "string", info = own ? await listed(ctx, session) : null;
  if (own && others.length) throw since("Something else was added to the session");
  if (info && info.title !== started) throw since("The session was renamed");
  await write(ctx, [...mine.map((id) => ({ room: roomOf(session), id, value: null })), ...(info ? [{ room: SESSIONS_ROOM, id: session, value: null }] : [])], now);
  return { removed: mine.length > 0 || !!info };
}

/** Moves a card to another lane, gives it another label, or both. */
export async function changeCard(ctx: WorkerCtx, input: unknown, now: number) {
  const { session, card, lane, label, expected } = given(input), { row } = await sessionNamed(ctx, session, now);
  if (lane === undefined && label === undefined) throw invalid("Say where the card goes (lane), or its label.");
  const { entries } = await itemsOf(ctx, row.session), r = readable(entries, row.kind, now), lanes = lanesIn(entries, row.kind);
  const at = r.board.lanes.flatMap((l) => l.cards.map((c) => ({ c, lane: l.lane }))).find((x) => x.c.id === card);
  if (!at) throw fail("not_found", "This card is not on the board. creative.session.read.v1 gives the ids.");
  if (r.isDown(at.c)) throw fail("conflict", "This card lies face down until the round is over, so it was left as it is.");
  const id = at.c.id, raw = await get(ctx, `${roomPrefix(roomOf(row.session))}/e/${id}`), was = (isRecord(raw) ? raw.value : null) as Card | null;
  if (!was) throw fail("not_found", "This card is not on the board any more.");
  const before = { ...(lane === undefined ? {} : { lane: at.lane.id }), ...(label === undefined ? {} : { label: was.label ?? "none" }) };
  if (!isStill(expected, before)) throw fail("conflict", "This card was moved or labelled again since, so it was left as it is.");
  const to = lane === undefined ? at.lane : laneNamed(lanes, lane), as = label === undefined ? was.label ?? undefined : labelNamed(label);
  const { label: _, ...rest } = was, next: Card = { ...rest, ...(lane === undefined ? {} : { lane: to.id }), ...(as ? { label: as } : {}) };
  const after = { ...(lane === undefined ? {} : { lane: to.id }), ...(label === undefined ? {} : { label: as ?? "none" }) };
  await write(ctx, [{ room: roomOf(row.session), id, value: next, was }], now);
  return {
    session: { id: row.session, title: row.title }, card: { id, text: next.text, lane: to.title, ...(as ? { label: as } : {}) },
    undo: { action: "creative.card.change.v1", input: { session: row.session, card: id, ...before, expected: after }, title: "Put the card back as it was" },
  };
}

/** Deterministic structured synthesis of one personal session: keyword themes, top-voted cards (when unhidden), decisions, open actions/questions, and a suggested next step. */
export async function synthesizeSession(ctx: WorkerCtx, input: unknown, now: number) {
  const place = await sessionNamed(ctx, given(input).session, now), { row } = place;
  const { entries, whole } = await itemsOf(ctx, row.session);
  const r = readable(entries, row.kind, now);
  const q = questionsOf(r.entries, row.kind, "");
  const { sealed } = agreementOf(r.entries);
  const todo = new Set(r.entries.flatMap(({ value }) => (value.t === "todo" ? [value.card] : [])));

  let down = 0;
  const openBoard: Board = {
    lanes: r.board.lanes.map(({ lane, cards }) => {
      const visible = cards
        .filter((c) => {
          if (r.isDown(c)) {
            down++;
            return false;
          }
          return true;
        })
        .map((c) => (r.hidden ? { ...c, votes: 0, voters: [] } : { ...c, voters: [] }));
      return { lane, cards: visible };
    }),
    cards: 0,
    votes: 0,
  };
  openBoard.cards = openBoard.lanes.reduce((n, l) => n + l.cards.length, 0);
  openBoard.votes = r.hidden ? 0 : openBoard.lanes.reduce((n, l) => n + l.cards.reduce((m, c) => m + c.votes, 0), 0);

  const byId = new Map<string, { text: string; lane: string; votes: number }>();
  for (const { lane, cards } of openBoard.lanes) {
    for (const c of cards) byId.set(c.id, { text: c.card.text.trim(), lane: lane.title, votes: c.votes });
  }

  const foundGroups = findGroups(openBoard, NO_STACKS, new Map());
  const clusters = foundGroups.map((g) => ({
    name: g.name,
    count: g.cards.length,
    cards: g.cards.flatMap((id) => {
      const text = byId.get(id)?.text;
      return text ? [text] : [];
    }),
  }));

  const topVoted = r.hidden
    ? []
    : [...byId.entries()]
        .filter(([, c]) => c.votes > 0 && c.text.length > 0)
        .sort(([, a], [, b]) => b.votes - a.votes)
        .slice(0, 5)
        .map(([id, c]) => ({ id, text: c.text, lane: c.lane, votes: c.votes }));

  const decisions: string[] = [];
  const openActions: string[] = [];
  const openQuestions: string[] = [];
  for (const { lane, cards } of openBoard.lanes) {
    for (const c of cards) {
      const text = c.card.text.trim();
      if (!text) continue;
      const is = outcomeOf(lane, c.card, { asks: q.asks.has(c.id), agreed: sealed.has(c.id), item: todo.has(c.id) });
      if (is === "decision" && decisions.length < 20) decisions.push(text);
      else if (is === "action" && !(DONE_LANES.has(lane.id) || c.card.changed) && openActions.length < 20) openActions.push(text);
      else if (is === "question" && !q.answered.has(c.id) && openQuestions.length < 20) openQuestions.push(text);
    }
  }

  const nextStep =
    openQuestions.length > 0
      ? `Answer the ${openQuestions.length === 1 ? "1 open question" : `${openQuestions.length} open questions`} before locking the plan.`
      : decisions.length > 0
        ? `Turn the ${decisions.length === 1 ? "1 decision" : `${decisions.length} decisions`} into a Canvas board or Builder app.`
        : openActions.length > 0
          ? `Follow up on the ${openActions.length === 1 ? "1 open action" : `${openActions.length} open actions`}.`
          : clusters.length > 0
            ? `Review the ${clusters.length === 1 ? "1 recurring theme" : `${clusters.length} recurring themes`} and promote what to decide.`
            : "Add or sort cards in this session to see what stands out.";

  const summary = whole ? cameTo(r, row.kind) : `${openBoard.cards} visible cards`;
  return {
    session: said(place, place.shelf, whole ? cameTo(r, row.kind) : undefined),
    summary,
    clusters,
    ...(topVoted.length ? { topVoted } : {}),
    decisions,
    openActions,
    openQuestions,
    nextStep,
    ...(down ? { faceDown: down } : {}),
    ...(r.hidden ? { votesHidden: true as const } : {}),
    ...(!whole ? { incomplete: true as const } : {}),
    open: link(row.session),
    private: true as const,
  };
}

/** Rewords one card's text when it is visible and has no votes, answers, or linked tasks yet, with conflict-safe undo. */
export async function editCard(ctx: WorkerCtx, input: unknown, now: number) {
  const { session, card, text, expected } = given(input), { row } = await sessionNamed(ctx, session, now);
  const nextText = typeof text === "string" ? text.trim() : "";
  if (!nextText) throw invalid("Write the card's new words.");
  if (nextText.length > LIMITS.text) throw invalid(`Keep each card under ${LIMITS.text} characters.`);

  const { entries } = await itemsOf(ctx, row.session), r = readable(entries, row.kind, now);
  const at = r.board.lanes.flatMap((l) => l.cards.map((c) => ({ c, lane: l.lane }))).find((x) => x.c.id === card);
  if (!at) throw fail("not_found", "This card is not on the board. creative.session.read.v1 gives the ids.");
  if (r.isDown(at.c)) throw fail("conflict", "This card lies face down until the round is over, so it was left as it is.");

  const id = at.c.id;
  if (entries.some((e) => e.id !== id && (e.value as { card?: string }).card === id)) {
    throw fail("conflict", "This card already has votes, answers, or a task, so its words were left as they are.");
  }
  const raw = await get(ctx, `${roomPrefix(roomOf(row.session))}/e/${id}`), was = (isRecord(raw) ? raw.value : null) as Card | null;
  if (!was) throw fail("not_found", "This card is not on the board any more.");
  if (!isStill(expected, { text: was.text })) {
    throw fail("conflict", "This card's words were changed since, so it was left as it is.");
  }

  const next: Card = { ...was, text: nextText };
  await write(ctx, [{ room: roomOf(row.session), id, value: next, was }], now);
  return {
    session: { id: row.session, title: row.title },
    card: { id, text: next.text, lane: at.lane.title },
    open: link(row.session),
    undo: {
      action: "creative.card.edit.v1",
      input: { session: row.session, card: id, text: was.text, expected: leftAs({ text: nextText }) },
      title: "Put the card's words back",
    },
  };
}
