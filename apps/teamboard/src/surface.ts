// One surface (labs `surface`, a core setting the shell follows; CONTRACT § 5 "One surface"): a card on the personal board can
// be the same object as a note in Notes and a sticky on a Canvas board. The shell keeps the link on this device, asks the board
// to take a note the person puts here (`surface.take`; the person picks the column) and tells it the object's text
// (`surface.state`); the board keeps the card as an ordinary task, follows the object (surfaceSteps in @mini/types/oneSurface)
// and shows where else it lives. Only the personal board, which is kept on this device: an organisation's board would carry the
// note's words to the team, so it is refused and says so. Pure: no DOM, no host.
import { SURFACE_TEXT_MAX } from "@mini/types/oneSurface";

export const NOTES_APP = "dev.mini.notes";
export const BOARD_APP = "dev.mini.teamboard";
/** What the board says when the person puts a card in Notes. */
export const puttingWords = "Putting this card in Notes. It stays one card: edit it in either place.";
/** What the personal board is called on the other side ("Also on: Personal board"). */
export const BOARD_WHERE = "Personal board";
/**
 * Who wrote a linked card's words, as the personal board records it (`Task.writtenBy`). They came from a note or a sticky, which
 * an app or an agent may have written, so a bot never takes the card as its owner's own words: the owner starts it, as for any
 * card an app wrote.
 */
export const SURFACE_WRITER = "external:One surface";
/** A title is at most this long on the personal board (personal.ts `titleOk`). */
export const TITLE_MAX = 200;
/** How long the column question waits before it answers "not now": well inside the shell's SURFACE_TAKE_WAIT_MS. */
export const PICK_WAIT_MS = 100_000;

export interface CardText { title: string; notes: string }

/**
 * A note's text as a card: its first line that has words is the title (trimmed; the rest of an overlong first line starts the
 * notes), and everything after that line is the notes, as written. Blank lines above the title are left out. A note with no
 * words is "Untitled".
 */
export function cardOfText(text: string): CardText {
  const lines = text.split("\n");
  const i = lines.findIndex((l) => l.trim() !== "");
  if (i < 0) return { title: "Untitled", notes: "" };
  const first = (lines[i] ?? "").trim();
  const rest = lines.slice(i + 1).join("\n");
  if (first.length <= TITLE_MAX) return { title: first, notes: i + 1 < lines.length ? rest : "" };
  const cut = first.lastIndexOf(" ", TITLE_MAX);
  const at = cut > TITLE_MAX / 2 ? cut : TITLE_MAX;
  const tail = first.slice(at).trim();
  return { title: first.slice(0, at).trimEnd(), notes: i + 1 < lines.length ? `${tail}\n${rest}` : tail };
}

/** A card as a note's text: the title, then the notes on the lines below it. */
export function textOfCard(c: CardText): string {
  return c.notes ? `${c.title}\n${c.notes}` : c.title;
}

/** Whether the card shows `text` (as a card can: the same title and notes). */
export function cardShows(text: string, c: CardText): boolean {
  const want = cardOfText(text);
  return want.title === c.title && want.notes === c.notes;
}

/**
 * What a linked card reads as, for following the object: the object's own text while the card shows it (so a note's trailing
 * space or blank first line is never sent back as an edit), else the card's own words as text.
 */
export function cardText(objectText: string | undefined, c: CardText): string {
  return objectText !== undefined && cardShows(objectText, c) ? objectText : textOfCard(c);
}

/** The form a text takes on a card, so what the board and the object last agreed on compares with what the card reads as. */
export const asCard = (text: string): string => textOfCard(cardOfText(text));

/** The longest text a linked card carries. */
export const tooLong = (c: CardText): boolean => textOfCard(c).length > SURFACE_TEXT_MAX;
export const TOO_LONG_CARD = `Too long for a note that follows a card (${SURFACE_TEXT_MAX.toLocaleString("en")} characters at most). Shorten its notes first.`;
/** The same limit, on a card that is linked already: the other places are behind until it is shorter. */
export const TOO_LONG_HERE = `Too long to share (${SURFACE_TEXT_MAX.toLocaleString("en")} characters at most): the other places keep the last version that fit until this is shorter.`;

export interface SurfaceBoardState { personal: boolean; loaded: boolean; canWrite: boolean }

/** Why this board cannot hold or follow a linked card now, in words the shell shows, or null when it can. */
export function surfaceRefusal(s: SurfaceBoardState): string | null {
  if (!s.personal) return "This is your team's board, and a linked card stays on this device. Only your personal board, in a personal workspace, can hold one.";
  if (!s.loaded) return "The board is not open yet.";
  if (!s.canWrite) return "This board is view only.";
  return null;
}

/** "A", "A and B", "A, B and C". */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What the delete dialog says of the other places: they keep it, and stop following this card. Nothing is deleted there. */
export function deleteWords(where: readonly string[]): string {
  if (!where.length) return "";
  return `It is removed from this board only. ${listOf(where)} ${where.length === 1 ? "keeps" : "keep"} it, and no longer ${where.length === 1 ? "follows" : "follow"} this card.`;
}

/** What the board says after a linked card is deleted: the other places stay. */
export function deletedWords(where: readonly string[]): string {
  return where.length ? `Task deleted. Still in ${listOf(where)}.` : "Task deleted";
}

/** What "Make a separate copy" says: the other places keep their words and stop following this card. */
export function separateWords(where: readonly string[]): string {
  if (where.length <= 1) return `Separate now: ${where[0] ?? "the other place"} keeps its own copy and no longer follows this card.`;
  return `Separate now: ${listOf(where)} keep their own copy and no longer follow this card.`;
}

/** The label of the button that opens the object in another app: "Open in Notes", "Open on Launch canvas". */
export const openLabel = (e: { app: string; appName: string; where: string }): string => (e.app === NOTES_APP ? `Open in ${e.appName}` : `Open on ${e.where}`);
