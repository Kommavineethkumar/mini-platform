// Launch cards (Labs, `labsLaunchCard`, off by default): turn a finished session into a card that credits everyone and
// put it on the Launches shelf of the workspace, where everyone who works there sees it on Creative's Home.
//
// From "Apps made together", the live-building prototype Vinny keeps for Mini: its publish flow gives an app a name, a
// one-line pitch, a colour and an icon, previews the launch card on the feed and credits the co-builders. What is Mini's
// own here:
//   - the picture on the card is the session itself, drawn small: its lanes as columns, each card a tile that is
//     brighter the more votes it got, and the room's top pick lifted out as a sticker. No two cards look alike, because
//     no two sessions are alike, and nobody has to choose an icon;
//   - the credits are worked out from what people did, not typed in: everyone who wrote a card, voted or reacted is
//     on it, each with one plain line ("Hosted", "Wrote the top pick", "Wrote 6 cards"), and the people who did the most
//     come first. A name is never left out to make room; past the cap the card says how many more;
//   - the pitch starts as the room's own words (the top pick), so a card is ready in one press;
//   - it stays inside Mini: the shelf is a room of the workspace, so only the people who can open the workspace see it,
//     and a personal workspace keeps it on this device.
// Everything here is pure: the share sheet, the shelf and the tests share it.

import { boardOf, isKind, KIND_LABEL, LIMITS, oneLine, recapOf, tallyOf, type Board, type Entry, type Item, type Kind, type Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const LAUNCH_CARD_SETTING = "labsLaunchCard";
/** The lab is on only when the setting is exactly `true`. */
export function launchCardLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return !!settings && typeof settings === "object" && settings[LAUNCH_CARD_SETTING] === true;
}

/** The room of a workspace that holds its launch cards: Creative's feed inside Mini. */
export const LAUNCHES_ROOM = "launches";
/** One launch card per session: posting again replaces it. */
export const launchId = (session: string): string => `l:${session}`;

/** The colours a card can take. "kind" is the session's own colour. Each is said in words beside its swatch. */
export const TONES = ["kind", "progress", "agent", "ok", "warn", "danger"] as const;
export type Tone = (typeof TONES)[number];
export const TONE_NAME: Record<Tone, string> = { kind: "The session's colour", progress: "Blue", agent: "Violet", ok: "Green", warn: "Amber", danger: "Rose" };
export const isTone = (x: unknown): x is Tone => typeof x === "string" && (TONES as readonly string[]).includes(x);

/** How long a pitch may be: one line, as the prototype had it. */
export const PITCH_MAX = 120;
/** The most people the card names; the rest are counted. */
export const CREDITS_MAX = 24;
/** The most picks the card lists. */
export const PICKS_MAX = 3;
/** The most lanes, and tiles per lane, the picture draws. */
export const COVER_LANES = 4;
export const COVER_TILES = 8;

/** One person in the credits: who, and the one line that says what they did. */
export interface Credit { id: string; name: string; role: string }
/** One card of the picture: how bright it is (0 none to 3 most votes); `top` is the room's top pick. */
export interface Tile { heat: 0 | 1 | 2 | 3; top?: true }
export interface CoverLane { title: string; cards: number; tiles: Tile[] }
export interface LaunchPick { text: string; votes: number }

/** A launch card as it is kept in the workspace's launches room. */
export interface Launch {
  t: "launch"; v: 1;
  session: string; title: string; kind: Kind; pitch: string; tone: Tone;
  cover: CoverLane[]; picks: LaunchPick[];
  credits: Credit[]; more: number;
  cards: number; votes: number;
  /** When the session ran, if it was run live: shown as the day on the card. */
  day: number;
  by: Person; at: number;
}

// ---------------------------------------------------------------- credits

interface Tally { id: string; name: string; cards: number; votes: number; reacts: number; first: number; top: boolean; host: boolean }

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const HOSTED = "Hosted", TOOK_PART = "Took part";
/** The one line under a name: the thing they did that stands out most, in plain words. */
function roleOf(t: Tally, most: number, alone: boolean): string {
  if (t.host) return HOSTED;
  if (t.top) return "Wrote the top pick";
  if (t.cards > 1 && t.cards === most && alone) return "Wrote the most cards";
  if (t.cards > 0) return t.votes > 0 ? `${plural(t.cards, "card", "cards")}, ${plural(t.votes, "vote", "votes")}` : plural(t.cards, "card", "cards");
  if (t.votes > 0) return t.reacts > 0 ? `${plural(t.votes, "vote", "votes")}, ${plural(t.reacts, "reaction", "reactions")}` : plural(t.votes, "vote", "votes");
  return plural(t.reacts, "reaction", "reactions");
}

/**
 * Everyone who took part, from the session's own entries: whoever wrote a card, voted or reacted, plus the host. The
 * host comes first, then the person who wrote the top pick, then by how much each did (cards count most), then by who
 * joined in first. A card no person wrote (an app's) credits nobody.
 */
export function creditsOf(entries: Iterable<Entry<Item>>, topCard: string | null, host?: Person | null): Credit[] {
  const by = new Map<string, Tally>();
  const tally = (p: Person, at: number): Tally => {
    let t = by.get(p.id);
    if (!t) { t = { id: p.id, name: p.name, cards: 0, votes: 0, reacts: 0, first: at, top: false, host: false }; by.set(p.id, t); }
    if (at < t.first) t.first = at;
    return t;
  };
  const cardIds = new Set<string>();
  const list = [...entries];
  for (const e of list) if (e.value.t === "card") cardIds.add(e.id);
  for (const { id, value: v } of list) {
    if (v.t === "card" && v.by) { const t = tally(v.by, v.at); t.cards++; if (id === topCard) t.top = true; }
    else if (v.t === "vote" && cardIds.has(v.card)) tally(v.by, v.at).votes++;
    else if (v.t === "react" && cardIds.has(v.card)) tally(v.by, v.at).reacts++;
  }
  if (host && host.id.trim() !== "" && host.name.trim() !== "") tally(host, Number.MAX_SAFE_INTEGER).host = true;
  const all = [...by.values()];
  const most = Math.max(0, ...all.map((t) => t.cards));
  const alone = all.filter((t) => t.cards === most).length === 1;
  const weight = (t: Tally) => t.cards * 3 + t.votes + t.reacts;
  all.sort((a, b) => Number(b.host) - Number(a.host) || Number(b.top) - Number(a.top) || weight(b) - weight(a) || a.first - b.first || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  // Names off (Labs): beside a card with no name to it, who has none to their own would say who wrote it. Only the names are told then,
  // in the order of the alphabet, with the host as the host.
  if (list.some(({ value: v }) => v.t === "card" && v.anon === true && !v.by)) {
    all.sort((a, b) => Number(b.host) - Number(a.host) || a.name.localeCompare(b.name));
    return all.map((t) => ({ id: t.id, name: oneLine(t.name, 40), role: t.host ? HOSTED : TOOK_PART }));
  }
  return all.map((t) => ({ id: t.id, name: oneLine(t.name, 40), role: roleOf(t, most, alone) }));
}

/** "With Asha", "With Asha and Ben", "With Asha, Ben and 4 others": who made it, under the title. */
export function withLine(credits: readonly Pick<Credit, "name">[], more = 0): string {
  const names = credits.map((c) => c.name);
  const others = names.length > 2 ? names.length - 2 + more : more;
  if (names.length === 0) return "";
  if (names.length === 1) return others > 0 ? `With ${names[0]} and ${plural(others, "other", "others")}` : `With ${names[0]}`;
  if (others === 0) return `With ${names[0]} and ${names[1]}`;
  return `With ${names[0]}, ${names[1]} and ${plural(others, "other", "others")}`;
}

// ---------------------------------------------------------------- the picture

/** The board drawn small: the first lanes, each card a tile lit by its votes against the most any card got. */
export function coverOf(board: Board, topCard: string | null): CoverLane[] {
  const most = Math.max(0, ...board.lanes.flatMap((l) => l.cards.map((c) => c.votes)));
  const heat = (v: number): Tile["heat"] => (v <= 0 || most <= 0 ? 0 : (Math.min(3, Math.max(1, Math.ceil((3 * v) / most))) as Tile["heat"]));
  return board.lanes.slice(0, COVER_LANES).map(({ lane, cards }) => ({
    title: lane.title,
    cards: cards.length,
    tiles: cards.slice(0, COVER_TILES).map((c): Tile => (c.id === topCard ? { heat: heat(c.votes), top: true } : { heat: heat(c.votes) })),
  }));
}

// ---------------------------------------------------------------- drafting and posting

/** What the sheet starts from: everything worked out of the session, ready to post as it is. */
export interface Draft { title: string; pitch: string; tone: Tone; picks: LaunchPick[]; cover: CoverLane[]; credits: Credit[]; more: number; cards: number; votes: number }

/** The first words a card's pitch offers: the room's top pick, or failing that what the session is. */
export function defaultPitch(kind: Kind, picks: readonly LaunchPick[], cards: number): string {
  const top = picks[0];
  if (top) return oneLine(`Top pick: ${top.text}`, PITCH_MAX);
  return cards > 0 ? `${KIND_LABEL[kind]} with ${plural(cards, "card", "cards")}.` : KIND_LABEL[kind];
}

/**
 * A draft of the launch card for a session, from its entries. `hidden` is true while the votes are hidden: the card then
 * names no picks, lights no tiles and says no vote count, so a card never shows what the room has not seen yet.
 */
export function draftOf(input: { title: string; kind: Kind; entries: readonly Entry<Item>[]; me: string; host?: Person | null; hidden?: boolean }): Draft {
  const board = boardOf(input.entries, input.kind, input.me, true);
  const recap = recapOf(board, PICKS_MAX);
  const hidden = !!input.hidden;
  const topCard = hidden ? null : (recap.top[0]?.id ?? null);
  const picks = hidden ? [] : recap.top.map((c) => ({ text: c.text, votes: c.votes }));
  const cover = coverOf(board, topCard).map((l) => (hidden ? { ...l, tiles: l.tiles.map((): Tile => ({ heat: 0 })) } : l));
  const all = creditsOf(input.entries, topCard, input.host);
  return {
    title: oneLine(input.title, LIMITS.title), pitch: defaultPitch(input.kind, picks, board.cards), tone: "kind",
    picks, cover, credits: all.slice(0, CREDITS_MAX), more: Math.max(0, all.length - CREDITS_MAX),
    cards: board.cards, votes: hidden ? 0 : board.votes,
  };
}

/** The launch as it will be kept, from a draft the person may have edited. Title and pitch are trimmed to their limits. */
export function launchOf(draft: Draft, o: { session: string; kind: Kind; day: number; by: Person; at: number }): Launch {
  const title = oneLine(draft.title.trim() || "Untitled session", LIMITS.title);
  return {
    t: "launch", v: 1, session: o.session, title, kind: o.kind, pitch: oneLine(draft.pitch.trim(), PITCH_MAX), tone: draft.tone,
    cover: draft.cover, picks: draft.picks, credits: draft.credits, more: draft.more, cards: draft.cards, votes: draft.votes,
    day: o.day, by: o.by, at: o.at,
  };
}

/** The card as plain text, to paste into a note or a message. */
export function launchText(l: Launch, day: string): string {
  const out = [`# ${l.title}`];
  if (l.pitch) out.push("", l.pitch);
  out.push("", [KIND_LABEL[l.kind], day.trim(), tallyOf(l) || "No cards"].filter((s) => s !== "").join(" · "));
  if (l.picks.length > 0) { out.push("", "## Picks", ""); for (const [i, p] of l.picks.entries()) out.push(`${i + 1}. ${p.text} (${plural(p.votes, "vote", "votes")})`); }
  if (l.credits.length > 0) {
    out.push("", "## Credits", "");
    for (const c of l.credits) out.push(`- ${c.name}: ${c.role}`);
    if (l.more > 0) out.push(`- And ${plural(l.more, "other", "others")}`);
  }
  return out.join("\n");
}

// ---------------------------------------------------------------- the shelf

/** Whether a person is in a launch's credits. */
export const credited = (l: Launch, me: string): boolean => l.credits.some((c) => c.id === me);

/** The launches of a workspace, newest first. */
export function shelfOf(entries: Iterable<Entry<unknown>>): (Launch & { id: string })[] {
  const out: (Launch & { id: string })[] = [];
  for (const e of entries) if (launchProblem(e.id, e.value) === null) out.push({ ...(e.value as Launch), id: e.id });
  return out.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

/** The launches posted since a time by someone else: the ones the shelf brings in with a landing. */
export function newSince(shelf: readonly Launch[], since: number | null, me: string): Set<string> {
  if (since === null) return new Set();
  return new Set(shelf.filter((l) => l.at > since && l.by.id !== me).map((l) => l.session));
}

// ---------------------------------------------------------------- validation (strict: the room is shared)

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number, empty = false): x is string => typeof x === "string" && (empty || x.trim() !== "") && x.length <= max;
const isCount = (x: unknown, max = 100_000): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isPerson = (x: unknown): x is Person => isRecord(x) && isText(x.id, LIMITS.id) && isText(x.name, LIMITS.name);
const isCredit = (x: unknown): x is Credit => isRecord(x) && isText(x.id, LIMITS.id) && isText(x.name, LIMITS.name) && isText(x.role, 60);
const isTile = (x: unknown): x is Tile => isRecord(x) && (x.heat === 0 || x.heat === 1 || x.heat === 2 || x.heat === 3) && (x.top === undefined || x.top === true);
const isLane = (x: unknown): x is CoverLane => isRecord(x) && isText(x.title, 60) && isCount(x.cards) && Array.isArray(x.tiles) && x.tiles.length <= COVER_TILES && x.tiles.every(isTile);
const isPick = (x: unknown): x is LaunchPick => isRecord(x) && isText(x.text, LIMITS.text) && isCount(x.votes);

/** Why a value cannot be kept as a launch under `id`, or null when it can. */
export function launchProblem(id: string, x: unknown): string | null {
  if (!isRecord(x) || x.t !== "launch" || x.v !== 1) return "This is not a launch card.";
  if (!isText(x.session, 61) || id !== launchId(x.session)) return "This launch card is filed under the wrong session.";
  if (!isText(x.title, LIMITS.title)) return "Give the card a title.";
  if (!isText(x.pitch, PITCH_MAX, true)) return `Keep the pitch under ${PITCH_MAX} characters.`;
  if (!isKind(x.kind) || !isTone(x.tone)) return "This launch card has a colour or kind this version does not know.";
  if (!Array.isArray(x.cover) || x.cover.length > COVER_LANES || !x.cover.every(isLane)) return "This launch card's picture is not one Creative draws.";
  if (!Array.isArray(x.picks) || x.picks.length > PICKS_MAX || !x.picks.every(isPick)) return "This launch card's picks are not readable.";
  if (!Array.isArray(x.credits) || x.credits.length > CREDITS_MAX || !x.credits.every(isCredit) || !isCount(x.more)) return "This launch card's credits are not readable.";
  if (!isCount(x.cards) || !isCount(x.votes) || !isTime(x.day) || !isTime(x.at) || !isPerson(x.by)) return "This launch card is missing who posted it or when.";
  return null;
}

/** The room's validator: launch cards only. */
export const validLaunch = (id: string, value: unknown): string | null => launchProblem(id, value);

// ---------------------------------------------------------------- small looks

/** A person's presence hue (0 to 7), the same every time for the same id, so a face keeps its colour on every card. */
export function faceHue(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((h % 8) + 8) % 8;
}
/** How far a card leans on the shelf, in degrees: a little, and the same every time for the same session. */
export function leanOf(session: string): number {
  return (faceHue(`${session}.lean`) - 3.5) / 4.375;
}
