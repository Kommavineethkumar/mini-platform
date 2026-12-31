// Hand-offs between Creative, Canvas and Builder (docs/design/cross-app-flow.md, "Canvas, Creative and Builder"). One press
// here opens another app with small view params under one key, `handoff`: "Put on a board" (a session's cards, to Canvas) and
// "Make an app from this" (a card or the session, to Builder's prompt box). "Start a session about this" (Canvas) and "Get
// feedback in a session" (Builder) arrive here: Creative offers a new session to start, with the cards that came, and adds
// nothing until the person presses Start session. Pure but for `sendTo`, which is handed the shell.
//
// Private state stays here: who voted for what, and people's names, are never sent. While the votes are hidden, no count and
// no order made from them leaves Creative either: the cards go in the order they were written.
import { readWorkBlueprint, WORK_BLUEPRINT_LIMITS, type BlueprintStage, type WorkBlueprint } from "@mini/sdk";
import { cut as whole } from "./cut";
import { isKind, isLabel, KIND_LABEL, LABEL_TEXT, LIMITS, oneLine, tallyOf, voteCount, type Board, type CardView, type Kind, type LaneView } from "./model";

export const HANDOFF_KEY = "handoff";
export const HANDOFF_V = 1;
/** A hand-off older than this is not offered: view params can come back with a restored layout long after the press. */
export const HANDOFF_MAX_AGE_MS = 10 * 60_000;
/** The hand-offs already offered, on this device, so a reload that brings the same view params back offers nothing. */
export const HANDOFF_SEEN_KEY = "mini.creative.handoffs.v1";
export const HANDOFF_SEEN_MAX = 20;

export const APP_ID = { canvas: "dev.mini.canvas", creative: "dev.mini.creative", builder: "dev.mini.builder", agent: "dev.mini.agent" } as const;
export type AppKey = keyof typeof APP_ID;
export const APP_NAME: Record<AppKey, string> = { canvas: "Canvas", creative: "Creative", builder: "Builder", agent: "Agent" };

/** What Creative sends at most: Canvas takes 40 notes a group, 150 in all; Builder's prompt box 2000 characters. */
export const SEND_LIMITS = { title: 120, about: 600, groupItems: 40, total: 150, item: 600, prefill: 2000, lines: 40 } as const;
/** What Creative takes at most from another app. */
export const TAKE_LIMITS = { title: LIMITS.title, cards: 30, card: LIMITS.text } as const;

const ID = /^[a-z0-9]{8,40}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
export const cut = (s: string, max: number): string => (s.length > max ? `${whole(s, max - 1).trimEnd()}…` : s);

/** A new hand-off id: random, letters and digits only. */
export function handoffId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

/** The view params that open this session again, as Creative takes them (`parseParams`). */
export interface SessionBack { session: string; title: string; kind: Kind }

export const byVotes = (a: CardView, b: CardView) => b.votes - a.votes || a.card.at - b.card.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const byWritten = (a: CardView, b: CardView) => a.card.at - b.card.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A card as a sticky note says it: its label word first, its words, and its votes in plain words when they show. */
export function noteText(c: CardView, veiled: boolean): string {
  const label = isLabel(c.card.label) ? `${LABEL_TEXT[c.card.label]}: ` : "";
  const words = c.card.text.replace(/\r\n?/g, "\n").trim();
  const votes = !veiled && c.votes > 0 ? `\n\n${voteCount(c.votes)}` : "";
  return cut(`${label}${words}${votes}`, SEND_LIMITS.item);
}

export interface ToCanvas {
  handoff: {
    v: 1; id: string; at: number; from: "creative"; title: string; about: string; groups: { title: string; items: string[] }[]; back: SessionBack;
    /** New cards from the session (Trail, Labs): each note's card id on `work.cards`, group by group; only with the lab on. */
    cards?: string[][];
    /** The selected cards as slides ("Send to", PickedBar.tsx): Canvas makes a frame of each. A Canvas that does not know it puts them on the board as notes. */
    slides?: true;
    /** Optional portable Board Kit id carried to Canvas (ignored by older Canvas builds). */
    kitId?: string;
  };
}

const KIT_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/**
 * "Put on a board": one group per lane, named for it, with a note per card; most votes first when the votes show, else in
 * the order they were written. `board` must already be veiled when the votes are hidden (Session's board is), so no count
 * reaches this function then. Lanes past the board's limits keep their first cards, and the line under the title says so.
 * Given `cardId` (Trail's lab on, cardsLink.ts), the opaque id of each note's card goes beside the groups, so the board can
 * later tell which cards of the session it already has.
 */
export function toCanvas(s: SessionBack, board: Board, veiled: boolean, id: string, at: number, cardId?: (entry: string) => string, kitId?: string | null): ToCanvas {
  let room: number = SEND_LIMITS.total, cut_ = false;
  const ids: string[][] = [];
  const groups = board.lanes.map(({ lane, cards }) => {
    const sorted = [...cards].sort(veiled ? byWritten : byVotes);
    const keep = Math.max(0, Math.min(SEND_LIMITS.groupItems, room));
    if (sorted.length > keep) cut_ = true;
    const shown = sorted.slice(0, keep);
    room -= shown.length;
    if (cardId) ids.push(shown.map((c) => cardId(c.id)));
    return { title: lane.title, items: shown.map((c) => noteText(c, veiled)) };
  });
  const tally = veiled ? tallyOf({ cards: board.cards, votes: 0 }) : tallyOf(board);
  const about = [KIND_LABEL[s.kind], tally || "No cards", veiled ? "Votes hidden" : "", cut_ ? `The first ${SEND_LIMITS.groupItems} cards of each lane` : ""].filter(Boolean).join(" · ");
  const safeKit = typeof kitId === "string" && KIT_ID.test(kitId) ? kitId : undefined;
  return { handoff: { v: 1, id, at, from: "creative", title: cut(line(s.title), SEND_LIMITS.title) || "Session", about, groups, back: s, ...(cardId ? { cards: ids } : {}), ...(safeKit ? { kitId: safeKit } : {}) } };
}

/** The selected cards for a board, or for slides there: their lanes alone, in the order they are on the board. */
export function pickedToCanvas(s: SessionBack, board: Board, ids: ReadonlySet<string>, veiled: boolean, id: string, at: number, slides = false, cardId?: (entry: string) => string, kitId?: string | null): ToCanvas {
  const lanes = board.lanes.map((l) => ({ ...l, cards: l.cards.filter((c) => ids.has(c.id)) })).filter((l) => l.cards.length > 0);
  const cards = lanes.reduce((n, l) => n + l.cards.length, 0), votes = lanes.reduce((n, l) => n + l.cards.reduce((m, c) => m + c.votes, 0), 0);
  const { handoff } = toCanvas(s, { lanes, cards, votes }, veiled, id, at, slides ? undefined : cardId, kitId);
  return { handoff: { ...handoff, ...(slides ? { slides: true as const } : {}) } };
}

/** The lanes whose cards say most about what to build, first: what was decided, to build or to change. */
export const LEAD: Record<Kind, readonly string[]> = {
  brainstorm: ["decided", "shortlist", "ideas"],
  build: ["todo", "doing", "done"],
  review: ["change", "question", "good"],
  meeting: ["actions", "agenda", "notes"],
};
/** The lanes of a board in that order. One that people added comes after them, where it stands among the others they added. */
export function leadFirst(kind: Kind, lanes: readonly LaneView[]): LaneView[] {
  const order = LEAD[kind], at = (l: LaneView) => (order.includes(l.lane.id) ? order.indexOf(l.lane.id) : order.length);
  return [...lanes].sort((a, b) => at(a) - at(b));
}

export interface ToBuilder { handoff: { v: 1; id: string; at: number; from: "creative"; title: string; prefill: string; blueprint?: WorkBlueprint; back: SessionBack } }

const cap = (text: string) => (text.length > SEND_LIMITS.prefill ? `${whole(text, SEND_LIMITS.prefill - 1).trimEnd()}…` : text);

/**
 * "Make an app from this" for the whole session: a sentence, then each lane's cards as an outline, the lanes that say what to
 * build first (Decided, To build, To change, Actions), most votes first when the votes show. It goes into Builder's prompt
 * box; nothing is made until the person presses Make it there.
 */
export function sessionPrefill(s: SessionBack, board: Board, veiled: boolean): string {
  const lanes = leadFirst(s.kind, board.lanes).filter((l) => l.cards.length > 0);
  const out = [`Make an app from the session "${oneLine(s.title, LIMITS.title)}".`];
  let n = 0;
  for (const { lane, cards } of lanes) {
    if (n >= SEND_LIMITS.lines) break;
    out.push("", `${lane.title}:`);
    for (const c of [...cards].sort(veiled ? byWritten : byVotes)) {
      if (n++ >= SEND_LIMITS.lines) break;
      out.push(`- ${oneLine(c.card.text, 200)}`);
    }
  }
  return cap(out.join("\n"));
}

/**
 * Structured `WorkBlueprint` for a Creative session: extracts decisions from the lead lane, open items from
 * other lanes, and workflow stages from non-empty lanes in build/meeting sessions. Strictly respects `veiled`
 * (no vote counts or vote ordering when hidden) and never includes people's names or voter identities.
 */
export function sessionBlueprint(s: SessionBack, board: Board, veiled: boolean): WorkBlueprint | null {
  const nonEmpty = board.lanes.filter((l) => l.cards.length > 0);
  if (!nonEmpty.length) return null;
  const sortCards = (cards: readonly CardView[]) => [...cards].sort(veiled ? byWritten : byVotes);
  const leadId = LEAD[s.kind][0];
  const decisions: string[] = [];
  const items: string[] = [];
  for (const { lane, cards } of leadFirst(s.kind, nonEmpty)) {
    const target = lane.id === leadId ? decisions : items;
    const max = lane.id === leadId ? WORK_BLUEPRINT_LIMITS.decisions : WORK_BLUEPRINT_LIMITS.items;
    for (const c of sortCards(cards)) {
      if (target.length >= max) break;
      const text = oneLine(c.card.text, WORK_BLUEPRINT_LIMITS.item);
      if (text) target.push(text);
    }
  }
  const stages: BlueprintStage[] =
    (s.kind === "build" || s.kind === "meeting") && nonEmpty.length >= 2
      ? nonEmpty.slice(0, WORK_BLUEPRINT_LIMITS.stages).map(({ lane, cards }) => {
          const top = sortCards(cards)[0];
          const about = top ? oneLine(top.card.text, WORK_BLUEPRINT_LIMITS.stageAbout) : "";
          return { label: cut(line(lane.title), WORK_BLUEPRINT_LIMITS.stageLabel), ...(about ? { about } : {}) };
        })
      : [];
  const cardCount = nonEmpty.reduce((n, l) => n + l.cards.length, 0);
  const summary = [KIND_LABEL[s.kind], tallyOf({ cards: cardCount, votes: 0 })].filter(Boolean).join(" · ");
  return readWorkBlueprint({
    v: 1,
    source: "creative",
    title: cut(line(s.title), SEND_LIMITS.title) || "Session",
    summary,
    ...(stages.length ? { stages } : {}),
    ...(decisions.length ? { decisions } : {}),
    ...(items.length ? { items } : {}),
  });
}

/** "Make an app from this" for one card: the card's words, its notes and checklist (`more`, cardDetails.ts), and the session it came from. */
export function cardPrefill(s: SessionBack, c: CardView, more = ""): string {
  const label = isLabel(c.card.label) ? ` (${LABEL_TEXT[c.card.label].toLowerCase()})` : "";
  return cap(`Make an app for this idea${label} from the session "${oneLine(s.title, LIMITS.title)}":\n${c.card.text.trim()}${more ? `\n\n${more}` : ""}`);
}

export function toBuilder(s: SessionBack, prefill: string, id: string, at: number, blueprint?: WorkBlueprint | null): ToBuilder {
  return { handoff: { v: 1, id, at, from: "creative", title: cut(line(s.title), SEND_LIMITS.title) || "Session", prefill, ...(blueprint ? { blueprint } : {}), back: s } };
}

// ------------------------------------------------------------------ a new session from another app (arriving)

/** View params that open the source again: a Canvas link (`go`, maybe `board`), a Builder app (`project`), or an Agent chat (`conversationId`). */
export type Back =
  | { app: "canvas"; params: { go: string; board?: string } }
  | { app: "builder"; params: { project: string } }
  | { app: "agent"; params: { conversationId: string } };

const GO = /^[a-z0-9]{1,16}:\d{1,9}(,[a-z0-9]{1,16}:\d{1,9}){0,23}$/;
const BOARD = /^[A-Za-z0-9._-]{1,64}$/;
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

export function readBack(from: AppKey, v: unknown): Back | undefined {
  const b = rec(v);
  if (!b) return undefined;
  if (from === "canvas" && typeof b.go === "string" && GO.test(b.go) && (b.board === undefined || (typeof b.board === "string" && BOARD.test(b.board)))) {
    return { app: "canvas", params: { go: b.go, ...(typeof b.board === "string" ? { board: b.board } : {}) } };
  }
  if (from === "builder" && typeof b.project === "string" && PROJECT.test(b.project)) return { app: "builder", params: { project: b.project } };
  if (from === "agent" && typeof b.conversationId === "string" && PROJECT.test(b.conversationId)) return { app: "agent", params: { conversationId: b.conversationId } };
  return undefined;
}

export interface SessionArrival { id: string; from: AppKey; title: string; kind: Kind; cards: string[]; back?: Back }
export type Read<T> = { ok: true; value: T } | { ok: false; reason: string } | null;

/**
 * A new session another app asks Creative to offer, read from view params: null when they carry no hand-off (a session link
 * and anything else is left to the rest of Creative), a refusal in words when one is there but cannot be used.
 */
export function readSessionArrival(params: unknown, now: number): Read<SessionArrival> {
  const p = rec(params);
  if (!p || !(HANDOFF_KEY in p)) return null;
  const h = rec(p[HANDOFF_KEY]);
  const from = h && (h.from === "canvas" || h.from === "builder" || h.from === "agent") ? h.from : null;
  const refuse = (why: string): Read<SessionArrival> => ({ ok: false, reason: `${why} Try again from ${from ? APP_NAME[from] : "the other app"}.` });
  if (!h || !from || h.v !== HANDOFF_V || typeof h.id !== "string" || !ID.test(h.id)) return refuse("Creative could not read what was sent.");
  if (typeof h.at !== "number" || !Number.isFinite(h.at) || Math.abs(now - h.at) > HANDOFF_MAX_AGE_MS) return refuse("That was sent a while ago, so Creative did not offer it.");
  const title = typeof h.title === "string" ? cut(line(h.title), TAKE_LIMITS.title) : "";
  if (!title) return refuse("Creative could not read what was sent.");
  const raw = h.cards === undefined ? [] : h.cards;
  if (!Array.isArray(raw) || raw.length > TAKE_LIMITS.cards || !raw.every((c) => typeof c === "string")) return refuse(`Creative takes at most ${TAKE_LIMITS.cards} starting cards.`);
  const cards = (raw as string[]).map((c) => cut(c.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim(), TAKE_LIMITS.card)).filter((c) => c !== "");
  const back = readBack(from, h.back);
  return { ok: true, value: { id: h.id, from, title, kind: isKind(h.kind) ? h.kind : "brainstorm", cards, ...(back ? { back } : {}) } };
}

// ------------------------------------------------------------------ a session to begin (the launcher's "New" rows)

/** What the form of a new session is filled with. Nothing is started by it. */
export interface Begin { title: string; kind?: Kind }
/** `begin: { title?, kind? }` from view params: a title on one line, cut to its length, and one of the four kinds. Null when it holds neither. */
export function readBegin(params: unknown): Begin | null {
  const b = rec(rec(params)?.begin);
  if (!b) return null;
  const title = typeof b.title === "string" ? whole(line(b.title), LIMITS.title).trimEnd() : "";
  return title || isKind(b.kind) ? { title, ...(isKind(b.kind) ? { kind: b.kind } : {}) } : null;
}

/** The ids of hand-offs already offered, as stored: well-formed ids only, the newest last, at most HANDOFF_SEEN_MAX. */
export function readSeen(stored: unknown): string[] {
  return Array.isArray(stored) ? stored.filter((s): s is string => typeof s === "string" && ID.test(s)).slice(-HANDOFF_SEEN_MAX) : [];
}
export const addSeen = (seen: readonly string[], id: string): string[] => [...seen.filter((s) => s !== id), id].slice(-HANDOFF_SEEN_MAX);

// ------------------------------------------------------------------ opening the other app

export interface SendHost {
  request(method: string, path: string): Promise<unknown>;
  openView(o: { app: string; view: string; slot?: string; params: unknown }): void;
}
export type Sent = { ok: true } | { ok: false; message: string };
/** Where Creative can send: the apps it also takes work from; Board, which only takes a link (addToTask.ts); and Notes, whose
 *  "Save to Notes" sheet takes the recap (recapNote.ts). */
export type SendApp = AppKey | "board" | "notes";
const SEND_ID: Record<SendApp, string> = { ...APP_ID, board: "dev.mini.teamboard", notes: "dev.mini.notes" };
const SEND_NAME: Record<SendApp, string> = { ...APP_NAME, board: "Board", notes: "Notes" };
/** The view each opens in, where it is not the app's own `main`. */
const SEND_VIEW: Partial<Record<SendApp, { view: string; slot: string }>> = { notes: { view: "capture", slot: "pane" } };
export const APPS_PATH = "/api/v1/apps?context=current";
export const notInstalled = (to: SendApp) => `${SEND_NAME[to]} is not installed here. Install it from the Library, then try again.`;
export const turnedOff = (to: SendApp) => `${SEND_NAME[to]} is turned off. Turn it on in the Library, then try again.`;

/**
 * Open `to` with these params. The shell does not say whether an open worked (a refused one shows the shell's own notice), so
 * the installed apps are asked first, as Schedule's "Join in Mini" does, and a missing or switched-off app is said in plain
 * words. When the list cannot be read the view is opened anyway.
 */
export async function sendTo(to: SendApp, params: unknown, host: SendHost): Promise<Sent> {
  try {
    const apps = await host.request("GET", APPS_PATH).catch(() => null);
    if (Array.isArray(apps)) {
      const app = apps.find((a) => rec(a)?.id === SEND_ID[to]) as { enabled?: unknown } | undefined;
      if (!app) return { ok: false, message: notInstalled(to) };
      if (app.enabled === false) return { ok: false, message: turnedOff(to) };
    }
    host.openView({ app: SEND_ID[to], ...(SEND_VIEW[to] ?? { view: "main" }), params });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `${SEND_NAME[to]} could not be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
}
