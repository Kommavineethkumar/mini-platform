// Stain (labs, round ninety-eight; round seventy-seven's "a sheet to see or forget kept values"): the values from web pages
// the agent put into Mini in this workspace, as the Agent keeps them on this device for 7 days (core/stain-carry.ts): a
// note or a file it wrote, its memory, or a paste that carried the private clipboard flavour. A later chat that reads one
// back marks it again with its site, but until now the person could not see that list (a value kept through memory or a
// paste shows no mark anywhere) or forget one value short of the shell's Forget all. Shown in the memory sheet with the lab
// on: one row per value and site, with where it went and when, each with Forget, and Forget all behind a confirm. Forget
// asks the same forget the shell's sheet asks of the worker (core/stain-notes.ts), here as the person's own press in the
// Agent's own view: it only removes, in this workspace only, and nothing leaves Mini. A card or routing number is shown and
// spoken by its kind with its last digits, never in full. After a Forget the keyboard goes to the next row's Forget, or the
// one before it after the last row, or the sheet's Close once nothing is left; a polite status line says what went.
// Round one hundred and one: a Forget that took something also tells Mini's window (the controller's `forgetStainWritten`,
// ui/stainForgotTell.ts), so the value's marks leave the notes and files open in this window at once.
// Round one hundred and four: a row whose value the Agent wrote into a note or a file it knows (core/stain-carry.ts `spots`)
// gets one quiet Open for each, at most three, newest first ("Open note “Ferry refund”", "Open refund.md"): a press opens
// that note in Notes, or that file in the app that wrote it, beside the chat (ui/stainSpot.ts), and the status line says so.
// It only opens: nothing is written, sent or asked, and the keyboard stays on the button.
// Round one hundred and thirteen: a file the person renamed in Files since is shown and opened at its new path (Mini's window
// tells the Agent, and the controller's `noteStainMoved` follows it in storage; the list reads again), and a press on a note's
// Open first asks Notes whether it is in Trash (the controller's `stainNoteInTrash`): one that is reads "Note “Ferry refund” is
// in Trash", is not opened, and the status line says how to open it; the keyboard stays on the button.
// Round one hundred and thirty-four: the list says so before a press too. When it is shown with notes in it, the view asks
// Notes' Trash once for the notes listed (the controller's `stainNotesInTrash`, one call for the showing, not one per row), and
// a note there reads "Note “Ferry refund” is in Trash" at once, as on Mini's own card and What Stain kept. Its Open still asks
// again on a press, so a note restored since opens. When Notes cannot be asked, the rows show as before.
// Round one hundred and thirty-seven: a note can go to Trash or come back while the sheet stays open. When the view comes back
// (the document visible again after hidden, or the window focused again), the list asks Notes' Trash again, the same one call
// for the notes listed, at most once every 5 seconds, and the marks follow its answer; the keyboard stays where it is. With
// the lab off, or when Notes cannot be asked, the rows stay as they are.
// Round one hundred and fifty-two: the Agent's places asked again too. When the view comes back while the sheet lists values,
// with the lab on it reads the places again once, in-process with the same `stainWrittenList` its first read uses (the values
// of that first read still listed, never a card or routing number), at most once every 5 seconds with the first read
// counting, and then Notes' Trash once on that answer, as its first read does; this replaces round one hundred and
// thirty-seven's Trash-only ask. A place already shown keeps its place and a new one comes after (`keepSpotsOrder`), an answer
// older than the latest ask is dropped, a failure or an answer with no places leaves the rows, the status line is untouched,
// and the keyboard stays where it was, or goes to the first Open left in its row, else that row's Forget.
// Round one hundred and fifty-five: the sheet follows a run as it writes. When a run of this view (or a paste into its
// composer) keeps a new value or a new note or file for one in this workspace, the controller says so (`onStainKept`, once the
// write reached the Agent's own storage), and the open sheet reads its list again, 300 ms after the last word and one read at
// a time: rows and places shown keep their order and new ones come after (`liveRows`), the keyboard and the status line stay,
// Notes' Trash is asked on that answer at most once every 5 seconds, and a value forgotten since the read began stays
// forgotten. Nothing with the lab off or for another workspace; nothing is said aloud.
// Round one hundred and sixty-four: a place forgotten elsewhere takes a value's last places away while the sheet stays open. A
// read that went through and names the row with no notes or files (`keepSpotsOrder`) shows it as a fresh open with none
// would; a failure, an odd answer or an answer with no rows at all still leaves the rows.
// Round one hundred and seventy: a value forgotten elsewhere (What Stain kept, another Agent view, or its 7 days run out) leaves
// the list while the sheet stays open. A read that went through, is current and is wholly well formed takes away the rows it no
// longer names (`keptRows`), an answer with no rows taking them all; the others keep their order. A polite status line says
// what went ("No longer kept: … 1 is still kept."), and where the keyboard was in a row that went it goes to the next row's
// Forget, or the one before it, or the sheet's Close once nothing is left, as a Forget here does. A failure, an odd answer or
// an older answer leaves the rows. Nothing is stored, written, sent or asked anew.
// Round one hundred and eighty-five: Undo for a row's Forget. A Forget here had no way back short of the agent writing the
// value into Mini again, so a press meant for the row beside it lost the value's marks for good. Now a row's Forget is kept
// for an Undo as "Forget this value" from a mark is (round ninety-five: the Agent keeps what it removed on this device for two
// minutes, at most 8 at once), and a quiet "Undo" shows beside the status line, named for what it brings back ("Undo: keep
// refunds@… from harbourferries.example again"; a card or routing number by its kind). The keyboard still goes to the next
// row's Forget, so a run of Forgets is as before. Undo stays 10 seconds, longer while it has the keyboard, and goes once the
// keyboard leaves it after that, never from under it. Its press puts the entries back once (the controller's
// `restoreStainWritten`), the row returns in its place with the keyboard on its Forget, the status line says so, and the
// notes and files open in this window and the Agent's other views read again, so the marks come back. Too late (past the two
// minutes, or forgotten again since) says so and moves the keyboard to the first row's Forget, else Close; a failure keeps
// Undo with the keyboard on it. Forget all takes Undo away and keeps nothing for one. Restoring only marks more: nothing is
// washed, nothing leaves Mini, and no permission changes.
// Round one hundred and eighty-eight: Undo for Forget all. Forget all asked first, but once confirmed every value of the
// workspace, its notes and files and its marks were gone for good, and it took the row's Undo away. Now Forget all is kept for
// an Undo too, as one record of everything it took (the same two minutes on this device), and the same quiet Undo shows beside
// the status line, named for what it brings back ("Undo: keep all 3 values again"). It behaves as a row's Undo does: 10 seconds,
// longer while it has the keyboard; its press puts every entry back once, the rows return with the keyboard on the first row's
// Forget, the status line says so ("Kept all 3 values again. They are marked when read back. 3 are still kept."), and Mini's
// window and the Agent's other views read again. A later row's Forget or Forget all replaces it (only the latest is offered).
// Round two hundred (round one hundred and eighty-eight's gap "the keyboard going to Undo after Forget all"): a forget that
// leaves no row (Forget all, or the last row's Forget) moves the keyboard to the Undo it offers, not to the sheet's Close, so
// Enter once more cannot close the sheet and lose the Undo with it; with no Undo offered it goes to Close, as before. With rows
// left the keyboard still goes to the next row's Forget, so a run of Forgets works as before. Undo keeps its 10 seconds while
// it has the keyboard, as before, and the status line is unchanged.
// Round two hundred and three: the values past the first eight. The list showed the newest eight and counted the rest ("And 3
// more."), so a ninth value could be seen, opened or forgotten only by Forget all. Now the count has a quiet "Show them"
// (named "Show 3 more values", `aria-expanded` false) that lists every value kept here, each with its places, Opens and Forget,
// and the same button then reads "Show fewer" ("Show only the newest 8 values", `aria-expanded` true), so the keyboard keeps its
// place. Notes' Trash is asked once for the notes the newly listed rows name. A Forget, an Undo and a value forgotten elsewhere
// move the keyboard within all the rows listed; when the list falls to eight or fewer the button goes, and the keyboard on it
// moves to Forget all (or Close once nothing is left). Which way it shows is kept in memory for this showing only.
// Round two hundred and nine (round two hundred and six's search, in the Agent's own sheet): once more than eight values are
// kept, a find box sits over the list ("Find a value or site"). Typing lists every value whose value, site or kind holds the
// words (`writtenMatches`, What Stain kept's rules: an amount also by its amount written another way, a card or routing number
// only by its site and kind, never a digit), the fold of eight set aside while words are typed, and a line says how many
// match. A quiet Clear brings the list back with the keyboard in the box. Forgets, Undo and the keyboard count among the rows
// listed: a Forget moves to the next row listed, or the one before it, and once none listed is left while rows are, to the Undo
// just offered, else the box. Forget all still forgets everything; while the box hides rows its question says so, and it
// clears the words, as an Undo of a row the words no longer ask for does. The words live in this showing only.
import { Button, Field, IconButton, LinkButton, ago } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { amountOf, sameAmount } from "../core/stain-amount";
import { forgetKey, type WrittenRow } from "../core/stain-notes";
import { CLIPBOARD_VIA, MEMORY_VIA } from "../core/stain-carry";
import { stainOn } from "../core/stain-wash";
import type { Controller } from "./controller";
import { keptKind, keptSpoken } from "./StainKeptList";
import type { CarriedSpot } from "../core/stain-carry";
import { spotButton, spotFailedSaid, spotLabel, spotOpenedSaid, spotTrashSaid } from "./stainSpot";

/** The most rows listed until the person asks to see them all (round two hundred and three); the rest are counted. */
export const SHOWN = 8;

/** Round two hundred and three: the count's button, named for what a press does. */
export const writtenMoreLabel = (more: number): string => `Show ${more} more ${more === 1 ? "value" : "values"}`;
export const WRITTEN_FEWER_LABEL = `Show only the newest ${SHOWN} values`;

/** Round two hundred and three: the line beside it: "And 3 more." while folded, "All 11 shown." once every row is listed. */
export const writtenMoreLine = (total: number, all: boolean): string => (all ? `All ${total} shown.` : `And ${total - SHOWN} more.`);

/** How the find box's words and a row's words are compared (round two hundred and nine): case-blind, runs of spaces as one. */
const findForm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Round two hundred and nine: the names of a value's kind, as the find box knows them. A card or routing number by the kind
 * the row is listed as; otherwise an amount, an email address or a link when the value reads as one. Never a digit.
 */
function kindWords(value: string): readonly string[] {
  const kind = keptKind(value);
  if (kind === "card") return ["card number", "card numbers"];
  if (kind === "routing") return ["routing number", "routing numbers"];
  const v = value.trim();
  if (amountOf(v)) return ["amount", "amounts"];
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) return ["email address", "email addresses"];
  if (/^https?:\/\//i.test(v)) return ["link", "links"];
  return [];
}

/**
 * Round two hundred and nine (round two hundred and six's rules, from What Stain kept): whether a row is one the find box's
 * words ask for. They are looked for in the value as written, its site and the name of its kind ("card number", "email
 * addresses"), case-blind; an amount also matches an amount written another way ("€22" or "22 euros" finds "EUR 22.00"). A card
 * or routing number is listed by its kind and last digits, so only its site and kind find it, never a digit or its mask. Empty
 * words match every row. Pure.
 */
export function writtenMatches(row: Pick<WrittenRow, "value" | "origin">, words: string): boolean {
  const want = findForm(words);
  if (!want) return true;
  const masked = keptKind(row.value) !== undefined;
  const said = [row.origin, ...kindWords(row.value), masked ? "" : row.value];
  if (said.some((s) => s !== "" && findForm(s).includes(want))) return true;
  if (masked) return false;
  const asked = amountOf(words);
  const shown = amountOf(row.value);
  return !!asked && !!shown && sameAmount(shown, asked);
}

/** Round two hundred and nine: the find box's name and hint. */
export const WRITTEN_FIND_LABEL = "Find a value or site";

/** Round two hundred and nine: what the line under the find box says while words are typed in it. */
export function writtenFoundSaid(shown: number, of: number, words: string): string {
  if (shown === 0) return `No value here matches “${words.trim()}”. Clear the search to see all ${of}.`;
  return shown === of ? `All ${of} match.` : `${shown} of ${of} match.`;
}

/** Forget all's question; round two hundred and nine: while the find box hides rows (`matching` shown), it says it takes all. */
export function writtenForgetAllAsk(all: number, matching?: number): string {
  const what = all === 1 ? "1 value" : `${all} values`;
  const notOnly = matching !== undefined && matching < all ? `, not only the ${matching} that match the search` : "";
  return `Forget all ${what}${notOnly}? A later chat that reads them back won't mark them.`;
}

/** Round one hundred and thirty-seven: the least time between two asks of Notes' Trash while the sheet stays open. */
export const TRASH_AGAIN_MS = 5_000;

/** Round one hundred and fifty-five: how long the sheet waits after the last word of a keep before it reads the list again. */
export const LIVE_MS = 300;

/** Round one hundred and fifty-two: where the keyboard may be when the places are read again, and where it goes then. */
const OPEN = "[data-stain-written-spots] button";

/** One row's key, as the list keys its rows: the value as written and its site. */
const rowKey = (r: Pick<WrittenRow, "value" | "origin">) => `${r.value}\n${r.origin}`;

/** One place's key: a note by its id, a file by its app and path. */
const spotKey = (s: CarriedSpot) => (s.app === "notes" ? `notes\n${s.note}` : `${s.app}\n${s.path}`);

const sameSpot = (a: CarriedSpot, b: CarriedSpot) =>
  spotKey(a) === spotKey(b) && (a.app !== "notes" || b.app !== "notes" || a.title === b.title);

/**
 * Round one hundred and fifty-two: a row's places as read again laid over those shown: the places still there keep their order
 * (as read now, so a note's new title shows), and new ones come after them. The very `shown` list when nothing changed. Round
 * one hundred and sixty-four: an answer whose row has none takes the last places away (a place forgotten elsewhere), so the
 * row shows as a fresh open with none would. Pure.
 */
export function keepSpotsOrder(shown: readonly CarriedSpot[], now: readonly CarriedSpot[]): readonly CarriedSpot[] {
  if (!now.length) return shown.length ? [] : shown;
  const byKey = new Map(now.map((s) => [spotKey(s), s] as const));
  const kept = shown.flatMap((s) => byKey.get(spotKey(s)) ?? []);
  const keptKeys = new Set(kept.map(spotKey));
  const list = [...kept, ...now.filter((s) => !keptKeys.has(spotKey(s)))];
  return list.length === shown.length && list.every((s, i) => {
    const b = shown[i];
    return b !== undefined && sameSpot(s, b);
  }) ? shown : list;
}

/**
 * Round one hundred and fifty-two: the rows shown with the places read again for the rows `asked` names (never a card or
 * routing number), each kept in its order with new places after; a row the answer does not name keeps what it has. The very
 * `shown` list when nothing changed. Pure.
 */
export function placesAgainRows(shown: readonly WrittenRow[], answer: readonly WrittenRow[], asked: ReadonlySet<string>): readonly WrittenRow[] {
  const byKey = new Map(answer.map((r) => [rowKey(r), r] as const));
  let changed = false;
  const next = shown.map((r) => {
    const now = asked.has(rowKey(r)) && !keptKind(r.value) ? byKey.get(rowKey(r)) : undefined;
    if (!now) return r;
    const spots = keepSpotsOrder(r.spots, now.spots);
    const places = now.places.length ? now.places : r.places;
    const at = Math.max(r.at, now.at);
    const samePlaces = places.length === r.places.length && places.every((p, i) => p === r.places[i]);
    if (spots === r.spots && samePlaces && at === r.at) return r;
    changed = true;
    return { ...r, spots: [...spots], places: samePlaces ? r.places : [...places], at };
  });
  return changed ? next : shown;
}

/**
 * Round one hundred and fifty-five: the list as read again after a run kept something, laid over the rows shown: each row shown
 * keeps its place and its places in order with new ones after (`placesAgainRows`; never a card or routing number's), a row the
 * answer does not name keeps what it has, and rows new to the answer come after the others, in its order. The very `shown`
 * list when nothing changed. Pure.
 */
export function liveRows(shown: readonly WrittenRow[], answer: readonly WrittenRow[]): readonly WrittenRow[] {
  const have = new Set(shown.map(rowKey));
  const asked = new Set(shown.flatMap((r) => (keptKind(r.value) ? [] : [rowKey(r)])));
  const kept = placesAgainRows(shown, answer, asked);
  const added: WrittenRow[] = [];
  for (const r of answer) {
    if (have.has(rowKey(r))) continue;
    have.add(rowKey(r));
    added.push(r);
  }
  return added.length ? [...kept, ...added] : kept;
}

/**
 * Round one hundred and seventy: the rows shown less those an answer no longer names (a value forgotten elsewhere, or past its 7
 * days), in their order, with the rows that went. An answer with anything that is not a row takes nothing away; one with no rows
 * takes them all. The very `shown` list when none went. Pure.
 */
export function keptRows(shown: readonly WrittenRow[], answer: readonly unknown[]): { rows: readonly WrittenRow[]; gone: readonly WrittenRow[] } {
  const well = wellFormed(answer);
  if (well.length !== answer.length) return { rows: shown, gone: [] };
  const named = new Set(well.map(rowKey));
  const gone = shown.filter((r) => !named.has(rowKey(r)));
  return gone.length ? { rows: shown.filter((r) => named.has(rowKey(r))), gone } : { rows: shown, gone };
}

/** Only the rows of an answer that look like rows; anything else is left out. */
const wellFormed = (answer: readonly unknown[]): WrittenRow[] => answer.filter((r): r is WrittenRow =>
  !!r && typeof r === "object" && typeof (r as WrittenRow).value === "string" && typeof (r as WrittenRow).origin === "string" &&
  Array.isArray((r as WrittenRow).spots) && Array.isArray((r as WrittenRow).places) && typeof (r as WrittenRow).at === "number");

/** The value as the row shows it: a card or routing number by its kind and last digits, anything else as written. */
export function writtenShown(value: string): string {
  const kind = keptKind(value);
  const digits = value.replace(/\D/g, "");
  if (kind === "card") return `Card number ending ${digits.slice(-4)}`;
  if (kind === "routing") return `Routing number ending ${digits.slice(-3)}`;
  return value;
}

/** An app the value went into, in words: memory and a paste are not apps. */
const placeWord = (p: string): string => (p === MEMORY_VIA ? "memory" : p === CLIPBOARD_VIA ? "a pasted message" : p);

/** "Notes", "Notes and Editor", "Notes, Editor and memory". */
function joined(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** "2 days ago" style, in the middle of a sentence: "just now", "5 min ago", "yesterday", "on Dec 3". */
function whenSaid(at: number, now: number): string {
  const w = ago(at, now);
  return /\d$/.test(w) && !/ago$/.test(w) ? `on ${w}` : `${w.charAt(0).toLowerCase()}${w.slice(1)}`;
}

/** The row's second line: "From harbourferries.example. In Notes and Editor, 2 h ago." */
export function writtenLine(row: Pick<WrittenRow, "origin" | "places" | "at">, now = Date.now()): string {
  return `From ${row.origin}. In ${joined(row.places.map(placeWord))}, ${whenSaid(row.at, now)}.`;
}

const keptSaid = (left: number) => left === 0 ? "None is kept now." : left === 1 ? "1 is still kept." : `${left} are still kept.`;

/** What the status line says after Forget: one row (`row`, with `left` still kept), or every row (no `row`). */
export function writtenForgotSaid(row: Pick<WrittenRow, "value" | "origin"> | undefined, left: number): string {
  const rest = keptSaid(left);
  if (!row) return left ? `The Forget all request finished. ${rest}` : `Forgot every value here. ${rest}`;
  return `Forgot ${keptSpoken(row)}. It is no longer marked when read back. ${rest}`;
}

/**
 * Round one hundred and seventy: what the status line says when values went from the list elsewhere (`gone`, with `left` still
 * kept): "No longer kept: refunds@… from harbourferries.example. 1 is still kept." A card or routing number is named by its kind.
 */
export function writtenGoneSaid(gone: readonly Pick<WrittenRow, "value" | "origin">[], left: number): string {
  const first = gone[0];
  const what = gone.length === 1 && first ? keptSpoken(first) : `${gone.length} values`;
  return `No longer kept: ${what}. ${keptSaid(left)}`;
}

/** What the status line says when storage would not forget. */
export const WRITTEN_FAILED = "It was not forgotten. Storage is busy.";

/** Round one hundred and eighty-five: how long Undo shows after a row's Forget, unless it has the keyboard. */
export const WRITTEN_UNDO_MS = 10_000;

/** Round one hundred and eighty-five: Undo's name: what it brings back, a card or routing number by its kind. */
export const writtenUndoLabel = (row: Pick<WrittenRow, "value" | "origin">): string => `Undo: keep ${keptSpoken(row)} again`;

/** Round one hundred and eighty-five: what the status line says once an Undo brought the value back (`left` now kept). */
export function writtenBackSaid(row: Pick<WrittenRow, "value" | "origin">, left: number): string {
  return `Kept ${keptSpoken(row)} again. It is marked when read back. ${keptSaid(left)}`;
}

/** Round one hundred and eighty-five: what the status line says when the forget can no longer be undone. */
export const WRITTEN_UNDO_LATE = "It can no longer be undone. The value stays forgotten.";

/** Round one hundred and eighty-five: what the status line says when storage would not put the value back. */
export const WRITTEN_UNDO_FAILED = "It was not kept again. Storage is busy.";

/** Round one hundred and eighty-eight: "1 value", "all 3 values", as Forget all's Undo and its status line name them. */
const allSaid = (count: number) => (count === 1 ? "1 value" : `all ${count} values`);

/** Round one hundred and eighty-eight: Forget all's Undo, named for how many values it brings back. */
export const writtenUndoAllLabel = (count: number): string => `Undo: keep ${allSaid(count)} again`;

/** Round one hundred and eighty-eight: what the status line says once Forget all's Undo brought `count` values back. */
export function writtenBackAllSaid(count: number, left: number): string {
  return `Kept ${allSaid(count)} again. ${count === 1 ? "It is" : "They are"} marked when read back. ${keptSaid(left)}`;
}

/** Round one hundred and eighty-eight: what the status line says when Forget all can no longer be undone. */
export const WRITTEN_UNDO_ALL_LATE = "It can no longer be undone. The values stay forgotten.";

/** Round one hundred and eighty-eight: what the status line says when storage would not put the values back. */
export const WRITTEN_UNDO_ALL_FAILED = "They were not kept again. Storage is busy.";

/** What an Undo brings back: one row's value (round one hundred and eighty-five), or every value Forget all took. */
type WrittenUndo = { id: string; row: Pick<WrittenRow, "value" | "origin"> } | { id: string; all: number };

const writtenScope = (c: Controller) => JSON.stringify([c.mini?.context?.account, c.mini?.context?.workspace]);

export function StainWritten({ c }: { c: Controller }) {
  if (!stainOn(c.mini?.settings) || typeof c.stainWrittenList !== "function") return null;
  const scope = writtenScope(c);
  return <StainWrittenWorkspace key={scope} c={c} scope={scope} />;
}

function StainWrittenWorkspace({ c, scope }: { c: Controller; scope: string }) {
  const [rows, setRows] = useState<WrittenRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryable = useRef(false);
  const owner = useRef<Controller>();
  const current = () => owner.current === c && stainOn(c.mini?.settings) && writtenScope(c) === scope;
  const [said, setSaid] = useState("");
  // The notes Notes listed in its Trash on a press here (round one hundred and thirteen), by id; asked again on each press.
  const [trashed, setTrashed] = useState<ReadonlySet<string>>(() => new Set());
  // Round one hundred and thirty-four: whether this showing already asked Notes' Trash for its listed notes, and the notes a
  // press answered since (fresher than that ask, so its late answer leaves them as the press said).
  const trashAsked = useRef(false);
  const pressedTrash = useRef(new Set<string>());
  // Round one hundred and thirty-seven: the rows on screen, when Notes' Trash was last asked, and which ask is the latest (an
  // older answer arriving after a newer ask is dropped).
  const shownRows = useRef<readonly WrittenRow[]>([]);
  const trashAsk = useRef(0);
  // Round one hundred and fifty-two: the values of this showing's first read (those still listed are asked again), when the
  // places were last read (the first read counts), which read is the latest (an older answer is dropped), and where the
  // keyboard was as the places read again were laid over the rows.
  const firstKeys = useRef<ReadonlySet<string> | undefined>();
  const placesAt = useRef(0);
  const listAsk = useRef(0);
  const refocus = useRef<{ el: HTMLElement; row: HTMLElement | null } | undefined>();
  // Round one hundred and fifty-five: when Notes' Trash was last asked (a run's keep asks it at most once every 5 seconds), and
  // the word of a keep waiting its 300 ms, whether a read for one is out, and whether another word came meanwhile.
  const trashAt = useRef(0);
  const live = useRef<{ timer?: ReturnType<typeof setTimeout>; out: boolean; again: boolean }>({ out: false, again: false });
  const [confirming, setConfirming] = useState(false);
  // Round two hundred and three: whether every row is listed (the person pressed Show them), and how many rows that makes.
  const [all, setAll] = useState(false);
  const allShown = useRef(false);
  const cap = (count: number) => (allShown.current ? count : Math.min(count, SHOWN));
  // Round two hundred and nine: the find box's words, for this showing only (the ref for answers that arrive later).
  const [words, setWordsShown] = useState("");
  const wordsNow = useRef("");
  const setWords = (w: string) => { wordsNow.current = w; setWordsShown(w); };
  const searching = () => findForm(wordsNow.current) !== "";
  /** The rows listed, in order: those the words ask for while words are typed, else the newest eight or every row. */
  const listedOf = <R extends Pick<WrittenRow, "value" | "origin">>(list: readonly R[]): readonly R[] =>
    searching() ? list.filter((r) => writtenMatches(r, wordsNow.current)) : list.slice(0, cap(list.length));
  const busy = useRef(false);
  // Round one hundred and eighty-five: the last row Forget that can be undone (round one hundred and eighty-eight: or Forget
  // all), its button, and whether its 10 seconds ran out while it had the keyboard (it goes once the keyboard leaves it).
  const [undo, setUndo] = useState<WrittenUndo | undefined>();
  const undoBtn = useRef<HTMLButtonElement>(null);
  const undoDue = useRef(false);
  const box = useRef<HTMLElement>(null);
  // Where the keyboard goes next: the `at`-th row's Forget; -1 the sheet's Close (else this list's heading); -2 Forget all;
  // -3 the confirm's Cancel; -4 the read-only Retry; -5 Undo (round two hundred; else Close); -6 the find box (round two
  // hundred and nine; else Close).
  const [focusReq, setFocusReq] = useState<{ n: number; at: number }>({ n: 0, at: -1 });
  const askFocus = (at: number) => setFocusReq((x) => ({ n: x.n + 1, at }));

  // `none`: where the keyboard goes when `at` is given and no row is left (round two hundred: Undo, when a forget offers one).
  const read = async (at?: number, none = -1) => {
    if (!current()) return;
    retryable.current = false;
    ++listAsk.current;
    try {
      const left = await c.stainWrittenList();
      if (!current()) return;
      const first = !firstKeys.current;
      if (first) firstKeys.current = new Set(left.map(rowKey));
      setRows(left);
      shownRows.current = left;
      setFailed(false);
      void markTrash(left);
      // Round one hundred and fifty-five: a keep heard before the first read was shown is read once it is.
      if (first && live.current.again) { live.current.again = false; heardKept(); }
      // Round two hundred and nine: among the rows listed; with rows left but none the words ask for, to the Undo just offered,
      // else the find box.
      if (at !== undefined) {
        const listed = listedOf(left);
        askFocus(listed.length ? Math.min(at, listed.length - 1) : left.length ? (none === -5 ? -5 : -6) : none);
      }
      return left;
    } catch {
      if (!current()) return;
      setRows([]);
      shownRows.current = [];
      retryable.current = true;
      setFailed(true);
      if (at !== undefined) askFocus(-4);
    }
  };

  /** Ask Notes' Trash once for this showing, for the notes the list shows (round one hundred and thirty-four). */
  const markTrash = async (left: readonly WrittenRow[]) => {
    if (trashAsked.current) return;
    await askTrash(left);
  };

  /**
   * Ask Notes' Trash, one call for the notes the list shows, and mark them as it answers (rounds one hundred and thirty-four
   * and thirty-seven). A press answered since the ask began is fresher, so it stays as the press said.
   */
  const askTrash = async (left: readonly WrittenRow[], every = false) => {
    if (typeof c.stainNotesInTrash !== "function") return;
    // Round two hundred and nine: the rows listed (those the words ask for while words are typed), or `every` row.
    const notes = (every ? left : listedOf(left)).flatMap((r) => r.spots.flatMap((s) => (s.app === "notes" ? [s.note] : [])));
    if (!notes.length) return;
    trashAsked.current = true;
    trashAt.current = Date.now();
    const ask = ++trashAsk.current;
    pressedTrash.current = new Set();
    const listed = await c.stainNotesInTrash(notes);
    if (!listed || !current() || ask !== trashAsk.current) return;
    setTrashed((had) => {
      const next = new Set(had);
      for (const n of notes) if (!pressedTrash.current.has(n)) { if (listed.has(n)) next.add(n); else next.delete(n); }
      return next.size === had.size && [...next].every((n) => had.has(n)) ? had : next;
    });
  };

  useLayoutEffect(() => {
    owner.current = c;
    trashAsked.current = false;
    pressedTrash.current = new Set();
    shownRows.current = [];
    firstKeys.current = undefined;
    placesAt.current = Date.now();
    void read();
    return () => { owner.current = undefined; };
  }, [c, scope]);

  // Round one hundred and thirteen: kept files followed a rename the person made in Files: read again, so the Opens name the
  // new path. Only the rows change; the keyboard stays where it is.
  useEffect(() => (typeof c.onStainMoved === "function" ? c.onStainMoved(() => { void read(); }) : undefined), [c, scope]);

  /**
   * Round one hundred and fifty-two: read the places again for the values of the first read still listed (never a card or
   * routing number), lay them over the rows, then ask Notes' Trash once on that answer. With none to ask, only Notes' Trash is
   * asked (round one hundred and thirty-seven). A failure, an odd answer, or one older than the latest read leaves the rows as
   * they are; a row it names with no places loses those shown (round one hundred and sixty-four). Round one hundred and seventy:
   * the list is read even with none to ask, and a row a wholly well-formed answer no longer names goes (`keptRows`), an answer
   * with no rows taking them all.
   */
  const placesAgain = async () => {
    if (!shownRows.current.length) return;
    const asked = new Set(shownRows.current.flatMap((r) => (firstKeys.current?.has(rowKey(r)) && !keptKind(r.value) ? [rowKey(r)] : [])));
    const ask = ++listAsk.current;
    let answer: unknown;
    try {
      answer = await c.stainWrittenList();
    } catch {
      if (!asked.size && current() && shownRows.current.length) void askTrash(shownRows.current);
      return;
    }
    if (!current() || ask !== listAsk.current || !Array.isArray(answer)) return;
    const { rows: next, gone } = keptRows(placesAgainRows(shownRows.current, wellFormed(answer), asked), answer);
    lay(next, gone);
    void askTrash(next);
  };

  /**
   * Lay rows read again over those shown, remembering where the keyboard was (rounds one hundred and fifty-two and -five). Round
   * one hundred and seventy: with rows `gone` (forgotten elsewhere), the status line says so, and where the keyboard was in a
   * row that went, or on a control that goes with the last row, it goes to the next row's Forget, or the one before it, or the
   * sheet's Close once nothing is left, as a Forget here does.
   */
  const lay = (next: readonly WrittenRow[], gone: readonly WrittenRow[] = []) => {
    if (next === shownRows.current) return;
    const was = shownRows.current;
    const a = document.activeElement;
    const inBox = a instanceof HTMLElement && box.current?.contains(a) ? a : undefined;
    let moveTo: number | undefined;
    if (gone.length && inBox) {
      const goneKeys = new Set(gone.map(rowKey));
      const li = inBox.closest<HTMLElement>("li");
      const at = li ? [...(box.current?.querySelectorAll<HTMLElement>("ul.mem-list > li") ?? [])].indexOf(li) : -1;
      // Round two hundred and nine: the rows listed, which are those the find box's words ask for while words are typed.
      const wasListed = listedOf(was);
      const wasRow = at >= 0 ? wasListed[at] : undefined;
      if (wasRow && goneKeys.has(rowKey(wasRow))) {
        const before = wasListed.slice(0, at).filter((r) => !goneKeys.has(rowKey(r))).length;
        const nextListed = listedOf(next);
        moveTo = nextListed.length ? Math.min(before, nextListed.length - 1) : next.length ? -6 : -1;
      } else if (!next.length && !inBox.matches(".menu-head, [data-stain-written-said]")) moveTo = -1;
      // Round two hundred and three: Show them / Show fewer goes once eight or fewer are left; the keyboard on it goes to
      // Forget all beside it.
      else if (next.length <= SHOWN && inBox.matches(".stain-written-more")) moveTo = -2;
    }
    refocus.current = moveTo === undefined && inBox?.matches(OPEN) ? { el: inBox, row: inBox.closest<HTMLElement>("li") } : undefined;
    shownRows.current = next;
    setRows([...next]);
    if (!gone.length) return;
    if (!next.length) setConfirming(false);
    setSaid(writtenGoneSaid(gone, next.length));
    if (moveTo !== undefined) askFocus(moveTo);
  };

  /**
   * Round one hundred and fifty-five: a run here kept a value or a place: read the list again 300 ms after the last word, one
   * read at a time (a word heard while one is out reads once more after it).
   */
  const heardKept = () => {
    const l = live.current;
    if (l.timer !== undefined) clearTimeout(l.timer);
    l.timer = setTimeout(() => {
      l.timer = undefined;
      if (l.out) { l.again = true; return; }
      void liveRead();
    }, LIVE_MS);
  };

  /**
   * Round one hundred and fifty-five: read the list again after a keep and lay it over the rows (`liveRows`), then ask Notes'
   * Trash on that answer if it was not asked in the last 5 seconds. An answer older than the latest read (a Forget's own read,
   * a view coming back) is dropped and read once more, so a value forgotten since stays forgotten and a new one still comes. A
   * failure or an odd answer leaves the rows. Before the first read is shown, it waits for it; with the list unread, nothing.
   */
  const liveRead = async () => {
    const l = live.current;
    if (!current() || retryable.current) return;
    if (!firstKeys.current) { l.again = true; return; }
    l.out = true;
    const ask = ++listAsk.current;
    let answer: unknown;
    try {
      answer = await c.stainWrittenList();
    } catch {
      answer = undefined;
    } finally {
      l.out = false;
    }
    if (!current()) return;
    if (ask !== listAsk.current) { l.again = false; heardKept(); return; }
    if (Array.isArray(answer)) {
      const { rows: next, gone } = keptRows(liveRows(shownRows.current, wellFormed(answer)), answer);
      if (next !== shownRows.current) firstKeys.current = new Set([...(firstKeys.current ?? []), ...next.map(rowKey)]);
      lay(next, gone);
      if (Date.now() - trashAt.current >= TRASH_AGAIN_MS) void askTrash(next);
    }
    if (l.again) { l.again = false; heardKept(); }
  };

  useEffect(() => {
    const off = typeof c.onStainKept === "function" ? c.onStainKept(() => { if (current()) heardKept(); }) : undefined;
    const l = live.current;
    return () => {
      off?.();
      if (l.timer !== undefined) clearTimeout(l.timer);
      l.timer = undefined;
      l.again = false;
    };
  }, [c, scope]);

  // Round one hundred and fifty-two: a place the keyboard was on went with the places read again: the keyboard goes to the
  // first Open left in its row, else that row's Forget, else the list's heading, and never falls out of the sheet.
  useLayoutEffect(() => {
    const was = refocus.current;
    refocus.current = undefined;
    if (!was) return;
    const now = document.activeElement;
    if (now && now !== document.body && now !== was.el) return;
    if (was.el.isConnected) { if (now !== was.el) was.el.focus(); return; }
    const row = was.row?.isConnected ? was.row : null;
    const forget = row ? [...row.children].find((e): e is HTMLElement => e instanceof HTMLElement && e.tagName === "BUTTON") : undefined;
    (row?.querySelector<HTMLElement>(OPEN) ?? forget ?? box.current?.querySelector<HTMLElement>(".menu-head"))?.focus();
  }, [rows]);

  // Round one hundred and thirty-seven: the view came back (shown again, or the window focused again) while the sheet stayed
  // open: ask again, at most once every 5 seconds, the first read counting. Round one hundred and fifty-two: the places are
  // read again first, then Notes' Trash on that answer. Only the places and marks change; the keyboard stays.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "hidden" || !current() || retryable.current) return;
      if (Date.now() - placesAt.current < TRASH_AGAIN_MS) return;
      placesAt.current = Date.now();
      void placesAgain();
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [c, scope]);

  // Round one hundred and eighty-five: Undo goes after 10 seconds, but never from under the keyboard.
  useEffect(() => {
    undoDue.current = false;
    if (!undo) return;
    const t = setTimeout(() => {
      if (document.activeElement && document.activeElement === undoBtn.current) undoDue.current = true;
      else setUndo(undefined);
    }, WRITTEN_UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  useEffect(() => {
    if (!focusReq.n) return;
    const el = box.current;
    const named = (label: string) => [...(el?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === label);
    // Each row's own Forget, never one of its Open buttons (round one hundred and four).
    const row = focusReq.at >= 0 ? el?.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")[focusReq.at] : undefined;
    const target = focusReq.at === -2 ? named("Forget all") : focusReq.at === -3 ? named("Cancel") : focusReq.at === -4 ? named("Retry saved values")
      : focusReq.at === -5 ? undoBtn.current ?? undefined
      : focusReq.at === -6 ? el?.querySelector<HTMLElement>("[data-stain-written-find] input") ?? undefined : row;
    const close = el?.closest(".mini-sheet")?.querySelector<HTMLButtonElement>(".dh button[aria-label='Close']");
    (target ?? close ?? el?.querySelector<HTMLElement>(".menu-head"))?.focus();
  }, [focusReq.n]);

  // Once the last row went, the heading and the status line stay, so the keyboard and the words have somewhere to be.
  if (!rows.length && !said && !failed) return null;
  // Round two hundred and nine: while words are typed the rows they ask for are listed, every one, and the fold of eight waits.
  const filtered = findForm(words) !== "";
  const more = filtered ? 0 : rows.length - SHOWN;
  const listed = filtered ? rows.filter((r) => writtenMatches(r, words)) : rows.slice(0, all ? rows.length : SHOWN);
  const finding = rows.length > SHOWN || words !== "";

  /**
   * Round two hundred and three: list every row, or only the newest eight again. The button stays the same element, so the
   * keyboard stays on it; listing more asks Notes' Trash once for the notes now listed (one call, so an ask still out for the
   * first eight, which it replaces, is covered too). Nothing is asked when the newly listed rows name no note.
   */
  const toggleAll = () => {
    const next = !allShown.current;
    allShown.current = next;
    setAll(next);
    const fresh = shownRows.current.slice(SHOWN).some((r) => r.spots.some((s) => s.app === "notes"));
    if (next && fresh && current()) void askTrash(shownRows.current);
  };

  /**
   * Round two hundred and nine: the find box's words changed. A search lists rows past the newest eight, so as one starts with
   * the list folded, Notes' Trash is asked once for the notes of every row when those past the eighth name one (as Show them
   * does); the words typed after that ask nothing.
   */
  const find = (w: string) => {
    const was = searching();
    setWords(w);
    if (was || !searching() || allShown.current || !current()) return;
    const fresh = shownRows.current.slice(SHOWN).some((r) => r.spots.some((s) => s.app === "notes"));
    if (fresh) void askTrash(shownRows.current, true);
  };

  const retry = async () => {
    if (!current() || !retryable.current || busy.current) return;
    busy.current = true;
    setRetrying(true);
    const left = await read(0);
    busy.current = false;
    if (current()) {
      setRetrying(false);
      if (left) setSaid(keptSaid(left.length));
    }
  };

  /** A press on an Open: a note Notes lists in its Trash is not opened (round one hundred and thirteen); anything else opens. */
  const open = async (spot: CarriedSpot) => {
    if (spot.app === "notes" && typeof c.stainNoteInTrash === "function") {
      const inTrash = await c.stainNoteInTrash(spot.note);
      if (!current()) return;
      if (inTrash !== undefined) pressedTrash.current.add(spot.note);
      if (inTrash !== undefined) setTrashed((had) => {
        if (had.has(spot.note) === inTrash) return had;
        const next = new Set(had);
        if (inTrash) next.add(spot.note); else next.delete(spot.note);
        return next;
      });
      if (inTrash) { setSaid(spotTrashSaid(spot)); return; }
    }
    setSaid(c.openStainSpot(spot) ? spotOpenedSaid(spot) : spotFailedSaid(spot));
  };

  const forget = async (row: WrittenRow | undefined, at: number) => {
    if (!current() || retryable.current || busy.current) return;
    busy.current = true;
    // Round one hundred and fifty-five: a read out for a run's keep began before this Forget, so its answer is dropped.
    ++listAsk.current;
    let kept: string | undefined;
    const count = shownRows.current.length;
    try {
      await c.forgetStainWritten(row ? { value: row.value, origin: row.origin } : undefined, (id) => { kept = id; });
      if (!current()) return;
      setConfirming(false);
      // Round one hundred and eighty-five: a row's Forget offers Undo (the latest only). Round one hundred and eighty-eight:
      // Forget all offers its own, in place of a row's.
      setUndo(!kept ? undefined : row ? { id: kept, row: { value: row.value, origin: row.origin } } : { id: kept, all: count });
      // Round two hundred and nine: Forget all took every row, not only those the words asked for, so the words go and its Undo
      // brings every row back unfiltered.
      if (!row) setWords("");
      // Round two hundred: with no row left (Forget all, or the last row's Forget) the keyboard goes to the Undo just offered,
      // not to Close, where one more press would close the sheet and its Undo with it. With rows left it still goes to the
      // next row's Forget, so a run of Forgets works as before.
      const left = await read(row ? at : -1, kept ? -5 : -1);
      if (current()) setSaid(left ? writtenForgotSaid(row, left.length) : "The Forget request finished.");
    } catch {
      if (current()) {
        setConfirming(false);
        setSaid(WRITTEN_FAILED);
        askFocus(row ? at : -2);
      }
    } finally { busy.current = false; }
  };

  /**
   * Round one hundred and eighty-five: Undo a row's Forget. Once the value came back the list is read again and the keyboard goes
   * to its row's Forget; too late, to the first row's Forget, else Close; a failure keeps Undo with the keyboard on it. Round one
   * hundred and eighty-eight: Forget all's Undo the same way, with the keyboard on the first row's Forget once they came back.
   */
  const restore = async () => {
    const u = undo;
    if (!u || !current() || busy.current || typeof c.restoreStainWritten !== "function") return;
    busy.current = true;
    ++listAsk.current;
    try {
      const back = await c.restoreStainWritten(u.id);
      if (!current()) return;
      setUndo(undefined);
      if (back > 0) {
        // Round two hundred and nine: the person sees what came back: Forget all's Undo, or a row the words no longer ask for,
        // clears the find box's words.
        if ("all" in u || !writtenMatches(u.row, wordsNow.current)) setWords("");
        const left = await read();
        if (!current()) return;
        if ("all" in u) {
          askFocus(left?.length ? 0 : -1);
          setSaid(left ? writtenBackAllSaid(u.all, left.length) : "The Undo request finished.");
          return;
        }
        const want = forgetKey(u.row.value);
        const at = listedOf(left ?? []).findIndex((r) => r.origin === u.row.origin && forgetKey(r.value) === want);
        askFocus(at >= 0 ? at : -1);
        setSaid(left ? writtenBackSaid(u.row, left.length) : "The Undo request finished.");
      } else {
        setSaid("all" in u ? WRITTEN_UNDO_ALL_LATE : WRITTEN_UNDO_LATE);
        askFocus(shownRows.current.length ? 0 : -1);
      }
    } catch {
      if (current()) {
        setSaid("all" in u ? WRITTEN_UNDO_ALL_FAILED : WRITTEN_UNDO_FAILED);
        undoBtn.current?.focus();
      }
    } finally { busy.current = false; }
  };

  return (
    <section ref={box} aria-label="Values from web pages the agent put into Mini">
      <div class="menu-head" tabIndex={-1} style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>Values from web pages the agent put into Mini</div>
      {rows.length > 0 && (
        <>
          <div class="mem-sub">
            Kept on this device for 7 days for Stain (Labs). When a later chat reads one back from a note, a file, memory or a paste, it is marked
            again with its site. Forget one and it is read back unmarked, and its marks leave the notes and files open in this window.
          </div>
          {finding && (
            <div data-stain-written-find>
              <Field type="search" icon="search" ariaLabel={WRITTEN_FIND_LABEL} placeholder={WRITTEN_FIND_LABEL} value={words} onInput={find}
                trailing={words !== "" && <LinkButton tone="muted" size="sm" class="stain-written-find-clear" label="Clear the search" onClick={() => { setWords(""); askFocus(-6); }}>Clear</LinkButton>} />
              {filtered && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }} data-stain-written-found>{writtenFoundSaid(listed.length, rows.length, words)}</div>}
            </div>
          )}
          <ul class="mem-list">
            {listed.map((r, i) => (
              <li key={`${r.value}\n${r.origin}`}>
                <div class="mem-text">
                  {writtenShown(r.value)}
                  <div class="mem-sub">{writtenLine(r)}</div>
                  {r.spots.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1)", marginTop: "var(--sp-05)" }} data-stain-written-spots>
                      {r.spots.map((spot) => (
                        <Button
                          key={spot.app === "notes" ? spot.note : spot.path}
                          size="sm"
                          kind="ghost"
                          label={spotLabel(spot, spot.app === "notes" && trashed.has(spot.note))}
                          title={spot.app === "notes" ? undefined : spot.path}
                          onClick={() => void open(spot)}
                        >
                          {spotButton(spot, spot.app === "notes" && trashed.has(spot.note))}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                <IconButton icon="trash" size={13} label={`Forget ${keptSpoken(r)}`} onClick={() => void forget(r, i)} />
              </li>
            ))}
          </ul>
          {confirming ? (
            <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }} data-stain-written-confirm>
              <span style={{ fontSize: "var(--fs-sm)", flex: 1 }}>
                {writtenForgetAllAsk(rows.length, filtered ? listed.length : undefined)}
              </span>
              <Button size="sm" kind="danger" onClick={() => void forget(undefined, -1)}>
                Forget all
              </Button>
              <Button size="sm" kind="ghost" onClick={() => { setConfirming(false); askFocus(-2); }}>
                Cancel
              </Button>
            </div>
          ) : (
            <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
              <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }}>{more > 0 ? writtenMoreLine(rows.length, all) : ""}</span>
              {more > 0 && (
                <Button size="sm" kind="ghost" class="stain-written-more" expanded={all} label={all ? WRITTEN_FEWER_LABEL : writtenMoreLabel(more)} onClick={toggleAll}>
                  {all ? "Show fewer" : "Show them"}
                </Button>
              )}
              <Button size="sm" kind="ghost" label="Forget all values the agent put into Mini" onClick={() => { setConfirming(true); askFocus(-3); }}>
                Forget all
              </Button>
            </div>
          )}
        </>
      )}
      {failed && <>
        <p role="alert">Mini could not read which values are still kept.</p>
        <Button size="sm" disabled={retrying} onClick={() => void retry()}>Retry saved values</Button>
      </>}
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
        <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }} data-stain-written-said>
          {said}
        </div>
        {undo && (
          // The kit's ghost button look, as a plain button so it can keep its own ref and hear the keyboard leave it.
          <button
            type="button"
            ref={undoBtn}
            class="btn ghost sm"
            aria-label={"all" in undo ? writtenUndoAllLabel(undo.all) : writtenUndoLabel(undo.row)}
            onBlur={() => { if (undoDue.current) setUndo(undefined); }}
            onClick={() => void restore()}
            data-stain-written-undo
          >
            Undo
          </button>
        )}
      </div>
    </section>
  );
}
