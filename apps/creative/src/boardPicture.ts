// The small picture of a session's board on the gallery of sessions (shelf.ts): what is drawn, worked out from the room's entries.
// It is the real board: its lanes in order, its cards in the order people gave them, their words, labels, pictures and votes.
//
// A picture hangs where anyone may look over a shoulder, and nobody asked before it was drawn, so it says less than the board does:
// - a card written in a writing round shows its back until the round is over, also to the person who wrote it;
// - a card written at a breakout table shows its back until everyone is back;
// - a card the host hid, or one put in the Parking lot, is not there at all;
// - while votes are hidden there is no count, no order by votes and no sign that there are votes;
// - no name is ever drawn, so a session with its names off keeps them off, and so does every other.
// Pure: SessionPicture.tsx draws it and readPictures.ts reads the rooms.
import { breakoutOf, breakoutOn, cardTables, joinsOf } from "./breakout";
import { calmOf, withoutCalm } from "./calm";
import { boardOf, isLabel, oneLine, rulesOf, veil, type CardView, type Entry, type Item, type Board, type Kind, type Label, type Lane } from "./model";
import { arranged, placesOf } from "./places";
import { ticketsOf, withoutParked } from "./park";
import { roundOf, roundOn } from "./round";

export interface PictureCard {
  id: string;
  /** Absent for a card that shows its back. */
  text?: string;
  down?: true;
  label?: Label;
  votes?: number;
  /** A small copy of the card's picture, a `data:` address checked by the board's own reader. */
  image?: string;
}
export interface PictureLane { id: string; title: string; /** The colour people gave it. */ color?: Lane["color"]; cards: PictureCard[]; more: number }
export interface BoardPicture { lanes: PictureLane[]; cards: number; down: number; /** When to look again, because cards turn over then. */ until?: number }

/** More cards than this never fit a lane of the picture. */
export const LANE_CARDS = 6;
const WORDS = 90;

const imageOf = (c: CardView): string | undefined => {
  const m = c.card.media as { src?: unknown } | undefined;
  return typeof m?.src === "string" && m.src.startsWith("data:image/") ? m.src : undefined;
};

/** A board as anyone may read it, whoever is looking: with what is hidden left out, and which of its cards lie face down. */
export interface Readable { entries: Entry<Item>[]; board: Board; hidden: boolean; isDown: (c: CardView) => boolean; until: number }
export function readable(all: readonly Entry<Item>[], kind: Kind, now: number, arrangement?: Readonly<Record<string, unknown>>): Readable {
  const shown = [...withoutCalm(all as Entry<Item>[], calmOf(all as Entry<Item>[]))] as Entry<Item>[];
  const entries = withoutParked(shown, ticketsOf(shown));
  const hidden = rulesOf(entries).hidden;
  const board = arranged(boardOf(entries, kind, ""), placesOf(arrangement));
  const round = roundOf(entries), writing = roundOn(round, now) ? round : null;
  const out = breakoutOf(entries), away = breakoutOn(out, now) ? out : null;
  const tables = away ? cardTables(entries, away, joinsOf(entries)) : null;
  // Whoever wrote it: neither a picture nor an answer can tell who is looking.
  const isDown = (c: CardView): boolean => (!!writing && c.card.fromApp === undefined && c.card.at >= writing.starts && c.card.at < writing.ends) || !!tables?.has(c.id);
  return { entries, board: hidden ? veil(board) : board, hidden, isDown, until: Math.min(writing?.ends ?? Infinity, away?.ends ?? Infinity) };
}

export function pictureOf(all: readonly Entry<Item>[], kind: Kind, now: number, arrangement?: Readonly<Record<string, unknown>>): BoardPicture {
  const { board: seen, hidden, isDown, until } = readable(all, kind, now, arrangement);
  let down = 0;
  const lanes = seen.lanes.map(({ lane, cards }): PictureLane => {
    const drawn = cards.map((c): PictureCard => {
      if (isDown(c)) { down++; return { id: c.id, down: true }; }
      const image = imageOf(c);
      return { id: c.id, text: oneLine(c.card.text, WORDS), ...(isLabel(c.card.label) ? { label: c.card.label } : {}), ...(!hidden && c.votes > 0 ? { votes: c.votes } : {}), ...(image ? { image } : {}) };
    });
    return { id: lane.id, title: lane.title, ...(lane.color ? { color: lane.color } : {}), cards: drawn.slice(0, LANE_CARDS), more: Math.max(0, drawn.length - LANE_CARDS) };
  });
  return { lanes, cards: seen.cards, down, ...(Number.isFinite(until) ? { until } : {}) };
}

/** What the picture says to someone who cannot see it: how full each lane is, and nothing a card says. */
export function pictureWords(p: BoardPicture): string {
  if (p.cards === 0) return "The board has no cards yet";
  const lanes = p.lanes.map((l) => `${l.title} ${l.cards.length + l.more}`).join(", ");
  return `The board: ${lanes}${p.down ? `. ${p.down === 1 ? "1 card is" : `${p.down} cards are`} face down` : ""}`;
}

/** Words cut into the lines of a small card. `room` is how many letters fit on one. */
export function wrapped(text: string, room: number, lines: number): string[] {
  const out: string[] = [];
  let line = "";
  const words = text.split(" ").filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string, next = line ? `${line} ${w}` : w;
    if ([...next].length <= room) { line = next; continue; }
    if (out.length === lines - 1 || (line === "" && lines === 1)) return [...out, `${[...next].slice(0, Math.max(1, room - 1)).join("").trimEnd()}…`];
    if (line) { out.push(line); line = ""; i--; continue; }
    // One word longer than the line: it goes on under itself.
    out.push([...w].slice(0, room).join(""));
    words[i] = [...w].slice(room).join(""); i--;
  }
  return line ? [...out, line] : out;
}
