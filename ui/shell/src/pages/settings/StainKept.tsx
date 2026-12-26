// Settings › Labs, under Stain while it is on, and a stained approval card's "See what Stain kept": what Stain's origin
// index keeps (`GET /api/v1/trust/stain-origins`, shell only). The addresses, amounts and numbers the Agent or a guest read
// on web pages, for a day, by the site they came from, so a send that carries one later is marked. The person can see them
// and forget one, or all after a confirm (`POST /api/v1/trust/stain-origins/forget`). A card or routing number is never
// shown by its digits: the host keeps only their hash, so it lists them masked, and a row it lists as another kind that
// reads as a card number is masked here too (round two hundred and twelve, `keptAsListed`). Forgetting changes no card already shown:
// a card says what was marked when it was raised.
//
// Round eighty: a press on a Stain mark in a Notes or Editor Preview opens the same sheet over the window, focused on that
// value (`focus`): its row is scrolled to, highlighted and given the keyboard, never its Forget, so the press forgets nothing.
// A row's Forget also asks the Agent to forget that value for its site (the marks come from the Agent's own kept list), then
// the relay asks again, so the mark leaves the open note or file. A marked value that is not in the list gets one "Forget this
// mark" beside the line that says so, which asks only the Agent. Round eighty-one: Forget all also asks the Agent to forget
// every value it kept for this workspace, so every mark leaves the open notes and files.
// Round eighty-nine: a mark whose value is an amount finds the row that says the same amount however it is written
// (`keptRowFor`; the reading is ../../state/stainAmount.ts, a copy of the Agent's).
// Round ninety-two: the sheet a press opened offers one quiet "Forget this value" under its status line, whether or not the
// list has the value (it takes the place of round eighty's "Forget this mark"). It asks only the Agent to forget that value
// for its site, with the lab on, and the relay asks again only once that went through, so the marks leave the open note and
// file and their text stays as it is. A row in the list stays: it is what the Agent read, with its own Forget.
// Round ninety-five: once "Forget this value" went through, a quiet Undo takes its place, with the keyboard on it, for 10
// seconds (longer while it has the keyboard, so it never goes from under it). Undo asks the Agent, with the lab on, to put the
// value back, and the relay asks again only once it did, so the marks come back in the open note and file. A row's Forget for
// that value, or Forget all, takes Undo away, since the value is forgotten again.
// Round one hundred and seven: from Settings › Labs and from a press on a mark, the sheet asks the Agent, as the person and
// with the lab on, which notes and files it put each shown value into (`readStainPlaces`, ../../state/stainPlaces.ts), and
// shows them under the value's row (or, for a pressed value the list lacks, under the status line) as quiet Opens: "Open note
// “Ferry refund”", "Open refund.md". A press opens that note or file beside what is in front with the routes Notes, the Editor
// and Files already take, and the sheet closes so the person sees it; where it could not open, the status line says so and
// the keyboard stays on the button. A Forget (a row's, Forget this value, Forget all) takes that value's Opens away, and an
// Undo that brought the value back asks again. From a stained card the sheet shows none: the card stays a decision.
// Round one hundred and ten: a file the person renamed in Files since is shown and opened at its new path (its name and
// tooltip say what it was), and a note in Notes' Trash reads "Note “Ferry refund” is in Trash": a press says so in the status
// line and keeps the keyboard on the button, and nothing opens (../../state/stainPlaces.ts, ../../state/stainMoves.ts).
// Round one hundred and forty (round one hundred and thirty-seven's gap): when the view comes back while the sheet stays open
// (the document visible again after being hidden, or the window focused again), Notes' Trash is asked again for the notes
// shown, one call for them all, at most once every 5 seconds (the sheet's own reads count), after reading the Stain switch
// again (`trashAgain`, ../../state/stainPlaces.ts `retrashStainPlaces`), and the marks follow. The keyboard stays where it
// is. A value forgotten or read again since that ask began stays as it is now, and an answer older than the latest ask is
// dropped. With the lab off, a hidden view, or a failed answer, the rows stay as they are.
// Round one hundred and forty-nine (round one hundred and forty's gap): the view coming back asks the Agent's places again
// instead (`placesAgain`, ../../state/stainPlaces.ts `rereadStainPlaces`: one `agent.stain.places.v1` call for the values the
// sheet asked about, then Notes' Trash once on its answer, renames followed), within the same 5 seconds, so a note or file the
// run wrote while the sheet was open shows. A place already shown keeps its place and a new one comes after (`keepShownOrder`);
// where a place the keyboard was on goes, it goes to the first Open left in that line, or to the list
// (../../frame/useStainPlaces.ts `useOpenFocusKept`). A value forgotten or read again since that ask began stays as it is now,
// and an answer older than the latest ask is dropped (the first read's too). The status line is untouched.
// Round one hundred and sixty-four (rounds one hundred and forty-nine's and fifty-two's gap): a place forgotten elsewhere takes
// a value's last places away while the sheet stays open. Where the Agent's answer asked again (current, well-formed, after a
// read that went through) gives a value that showed places none, its Opens go, as on a fresh open with none; a place gone
// from a value's list goes while the others keep their order. A refusal, a failure or an odd answer still leaves them.
// Round one hundred and eighty-two (round one hundred and seventy-nine's gap "the same on the What Stain kept sheet when the
// Agent's memory sheet forgets"): a Forget that went through elsewhere (the Agent's memory sheet's `stain.forgot`, heard by
// Mini's window, ../../state/stainKeptAsk.ts `onStainForgot`) asks the Agent's places again at once while the sheet stays open,
// the same `placesAgain` ask, without waiting for the view to come back or for the 5 seconds; a burst asks once
// (../../frame/useStainPlaces.ts `PLACES_FORGOT_MS`). While the view is hidden it asks nothing, and the next time the view
// comes back it asks even within the 5 seconds. The word carries nothing, and the answer is laid as any answer asked again.
// Round one hundred and ninety-one (round ninety-five's, one hundred and eighty-five's and one hundred and eighty-eight's gap
// "an Undo for the shell's What Stain kept rows or its Forget all"): a row's Forget and Forget all are kept for an Undo by Mini's
// own record (two minutes, in memory, only the latest) and by the Agent, and a quiet Undo shows under the status line for 10
// seconds (longer while it has the keyboard, never from under it). Its press reads the Stain switch again and puts back what
// went, in Mini's own record and then the Agent's marks, once; the rows come back with the keyboard on the row's Forget (the
// first row's after Forget all). Only one Undo shows at a time: a later forget of any kind replaces it.
// Round one hundred and ninety-seven (round one hundred and ninety-one's gap "Forget this value offered again for the pressed
// value after Undo brings its row back"): in the sheet a press on a mark opened, a row's Forget for the pressed value, or Forget
// all, takes Forget this value away; the Undo of that forget now offers it again once it went through, in the same spot and
// with the same name, when the pressed value's row is back in the list read again (or, for a value the list did not have, once
// Forget all's Undo went through, since the Agent was asked to put back its marks of the workspace). Only what that forget took
// away comes back: too late, the lab off, a failure, a listed value whose row is not in the list read again, or a Forget this
// value that had already gone before the forget offers nothing new. The keyboard still goes to the row's Forget, as before.
// Round two hundred (rounds one hundred and ninety-one's to one hundred and ninety-seven's gap "the keyboard going to Undo after
// a forget"): a forget that leaves no row (Forget all, or the last row's Forget) moves the keyboard to the Undo it offers, not
// to the sheet's Close, so Enter once more cannot close the sheet and lose the Undo with it; with no Undo offered (the record
// kept none) it goes to Close, as before. With rows left it still goes to the next row's Forget, so a run of Forgets works as
// before. Undo keeps its 10 seconds while it has the keyboard, as before, and the status line is unchanged.
// Round two hundred and six (round two hundred and three's gap "a search or filter over a long list"): once the list holds more
// than FIND_FROM rows, a find box over it narrows the rows shown to those whose value, site or kind holds the words typed
// (`keptMatches`; an amount also by its amount written another way, a card or routing number only by its site and kind, never
// a digit), and a line says how many match. The words live in this showing only. Forgets, Undo and the keyboard count among
// the rows shown: with none shown left the keyboard goes to the Undo offered, else the find box. Forget all still forgets
// everything, and its confirm says so while the box hides rows; it clears the words. An Undo that brings back a row the words
// no longer ask for clears them. Nothing new is read, stored or sent.
import { useEffect, useRef, useState } from "preact/hooks";
import type { StainKept, StainKeptList } from "@mini/types";
import { Button, Empty, ErrorNote, Field, Kbd, LinkButton, Portal, Sheet } from "@mini/kit";
import { useSlashFind } from "./slashFind";
import { api } from "../../api/client";
import { humanError } from "../common/errors";
import { useLoad, useRowMotion } from "../common/hooks";
import { Cap, ConfirmDialog, ListRow } from "../common/ui";
import { agoText } from "./runningModel";
import {
  closeStainKept, forgetAllMarksThenTell, forgetMarkThenTell, forgetValueMarks, onStainForgot, restoreKeptThenTell, restoreValueMarks, stainKeptAsk, stainLabOn,
} from "../../state/stainKeptAsk";
import { amountOf, sameAmount } from "../../state/stainAmount";
import { numberKind } from "../../state/stainNumber";
import {
  PLACES_AGAIN_MS, keepShownOrder, openStainPlace, placeButton, placeFailedSaid, placeLabel, placeTitle, placeTrashSaid, placesAsks, placesKey, readStainPlaces,
  rereadStainPlaces, type PlacesAsk, type StainPlace,
} from "../../state/stainPlaces";
import { PLACES_FORGOT_MS, useOpenFocusKept } from "../../frame/useStainPlaces";

type Kind = StainKept["kind"];

const KIND_NAMES: Record<Kind, { one: string; many: string }> = {
  address: { one: "Email address", many: "email addresses and links" },
  link: { one: "Link", many: "links" },
  amount: { one: "Amount", many: "amounts" },
  iban: { one: "Bank account", many: "bank account numbers" },
  phone: { one: "Phone number", many: "phone numbers" },
  card: { one: "Card number", many: "card numbers" },
  routing: { one: "Routing number", many: "routing numbers" },
};

/**
 * Round two hundred and twelve: the list as the sheet shows it. A row the host lists as another kind whose value reads as a
 * card number (`numberKind` in ../../state/stainNumber.ts: 13 to 19 digits with any separators, passing the Luhn check) is
 * a card number here, masked as the host lists one (`••••`), so it is shown, spoken and found only by its kind and site,
 * never by a digit. Every other row is the host's own. Pure.
 */
export function keptAsListed(list: StainKeptList): StainKeptList {
  let changed = false;
  const entries = list.entries.map((e) => {
    if (e.kind === "card" || e.kind === "routing" || e.display === null || numberKind(e.display) !== "card") return e;
    changed = true;
    return { ...e, kind: "card" as const, display: "••••" };
  });
  return changed ? { ...list, entries } : list;
}

/** The row's main words: the value as the host shows it, or, for a site's overflow, what it means. */
export function keptTitle(e: StainKept): string {
  return e.display ?? `More ${KIND_NAMES[e.kind].many} than Mini keeps`;
}

/** The row's second line: its kind, when it was seen, and whether its page showed more of its kind than is kept. */
export function keptSub(e: StainKept, now: number): string {
  if (e.display === null) return `Any of them sent on is marked · ${agoText(e.seenAt, now)}`;
  const parts = [KIND_NAMES[e.kind].one, agoText(e.seenAt, now)];
  if (e.overflowed) parts.push(`The page had more ${KIND_NAMES[e.kind].many}`);
  return parts.join(" · ");
}

/**
 * The row as it is spoken (its Forget's name and the status line after a forget): the value with its site, a card or routing
 * number by its kind (never its bullets or digits, so two cards of one site differ by place, not by sound), and a site's
 * overflow by what it stands for.
 */
export function keptSpoken(e: StainKept): string {
  if (e.display === null) return `more ${KIND_NAMES[e.kind].many} from ${e.site}`;
  if (e.kind === "card") return `a card number from ${e.site}`;
  if (e.kind === "routing") return `a routing number from ${e.site}`;
  return `${e.display} from ${e.site}`;
}

/** What the status line says after one row is forgotten; `left` counts what Stain still keeps, the rows not shown included. */
export function forgotSaid(e: StainKept, left: number): string {
  return `Forgot ${keptSpoken(e)}. ${left > 0 ? `Mini still keeps ${left}.` : "Mini keeps nothing from web pages now."}`;
}

/** How a row's value and a mark's value are compared: case-blind, without spaces (a card or routing number never matches). */
const sameShown = (a: string) => a.toLowerCase().replace(/\s+/g, "");

/**
 * The entry a mark's value stands for: of its site, the one whose shown value is the mark's (case-blind, without spaces).
 * A card or routing number is listed masked, so it is never found this way. Round eighty-nine: else, when the mark's value
 * is an amount, the site's amount row that says the same amount however it is written ("EUR 22.00" is the "€22" row; a
 * bare "$" is any dollar, as the Agent's `sameAmount` has it). Only an amount row matches by amount, never a card, a bank
 * account or another kind. Undefined when none is. Pure.
 */
export function keptRowFor(entries: readonly StainKept[], focus: { value: string; origin: string }): StainKept | undefined {
  const want = sameShown(focus.value);
  const same = entries.find((e) => e.site === focus.origin && e.display !== null && e.kind !== "card" && e.kind !== "routing" && sameShown(e.display) === want);
  if (same) return same;
  const money = amountOf(focus.value);
  if (!money) return undefined;
  return entries.find((e) => {
    if (e.site !== focus.origin || e.kind !== "amount" || e.display === null) return false;
    const shown = amountOf(e.display);
    return !!shown && sameAmount(shown, money);
  });
}

/** What the status line says when a mark's value is not in the list. */
export const notKeptSaid = (origin: string): string => `This value from ${origin} is not in the list now. Mini keeps what the Agent read on web pages for a day.`;

/**
 * What the status line says once "Forget this value" went through (round ninety-two). `listed`: the list still has the value's
 * row, which is what the Agent read and is not forgotten by this.
 */
export const markForgotSaid = (origin: string, listed = false): string =>
  `Forgot this value from ${origin} in notes and files.${listed ? " The list still keeps what the Agent read." : ""}`;

/** What the status line says when "Forget this value" is pressed while the lab is off: nothing is asked or changed. */
export const markLabOffSaid = "“Warn before web text is sent” is off, so nothing was forgotten.";

/** How long Undo stays after "Forget this value" went through, once it no longer has the keyboard (round ninety-five). */
export const MARK_UNDO_MS = 10_000;

/** What the status line says once Undo put the value back (round ninety-five). */
export const markBackSaid = (origin: string): string => `Marked this value from ${origin} again in notes and files.`;

/** What the status line says when Undo came too late: the Agent had nothing to put back any more. */
export const markGoneSaid = "It can no longer be undone. The value stays forgotten.";

/** What the status line says when Undo is pressed while the lab is off: nothing is asked or changed. */
export const markUndoLabOffSaid = "“Warn before web text is sent” is off, so nothing was marked again.";

/**
 * The value to ask the Agent to forget with a row: the pressed mark's own value for its row, else the row's shown value.
 * None for a card or routing number (listed masked) or an overflow (no value shown). Pure.
 */
export function markValueOf(e: StainKept, focus: { value: string; origin: string } | undefined, focusId: string | undefined): string | undefined {
  if (focus && e.id === focusId) return focus.value;
  return e.display !== null && e.kind !== "card" && e.kind !== "routing" ? e.display : undefined;
}

/** The id Mini's own record answered a forget with, for its Undo; undefined when it answered none or something else. */
export function keptUndoIdOf(answer: unknown): string | undefined {
  const undo = (answer as { undo?: unknown } | null | undefined)?.undo;
  return typeof undo === "string" && /^sto_[0-9a-f]{32}$/.test(undo) ? undo : undefined;
}

/** How long the Undo of a row's Forget or Forget all stays, once it no longer has the keyboard (round one hundred and ninety-one). */
export const KEPT_UNDO_MS = 10_000;

/** The Undo's name: what it brings back (a card or routing number by its kind, never its digits). */
export const keptUndoLabel = (which: StainKept | "all"): string =>
  which === "all" ? "Undo: keep everything kept from web pages again" : `Undo: keep ${keptSpoken(which)} again`;

/** What the status line says once Undo brought a row back; `left` counts what Stain keeps now, the rows not shown included. */
export const keptBackSaid = (e: StainKept, left: number): string => `Kept ${keptSpoken(e)} again. Mini keeps ${left}.`;

/** What the status line says once Undo brought everything back. */
export const keptBackAllSaid = (left: number): string => `Kept everything again. Mini keeps ${left}.`;

/** What the status line says when Undo came too late (past two minutes, or a later forget replaced it). */
export const keptGoneSaid = (which: StainKept | "all"): string =>
  `It can no longer be undone. ${which === "all" ? "Everything stays forgotten." : "It stays forgotten."}`;

/** What the status line says when Undo is pressed while the lab is off: nothing is asked or changed. */
export const keptUndoLabOffSaid = "“Warn before web text is sent” is off, so nothing was kept again.";

/** The words before a value's Opens (round one hundred and seven). */
export const PLACES_LEAD = "The Agent put it in";

/**
 * A value's notes and files as quiet Opens (round one hundred and seven): each names what it opens ("Open note “Ferry
 * refund”"), and its accessible name says where ("… in Notes", "… in Editor, at docs/refund.md").
 */
function PlacesLine({ places, busy, onOpen }: { places: readonly StainPlace[]; busy: boolean; onOpen: (p: StainPlace) => void }) {
  return (
    <div class="muted" data-stain-places style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "var(--sp-2)", padding: "0 var(--sp-3) var(--sp-2)" }}>
      <span>{PLACES_LEAD}</span>
      {places.map((p) => (
        <LinkButton key={p.app === "notes" ? p.note : p.path} tone="muted" size="sm" class="stain-open-place" disabled={busy} label={placeLabel(p)}
          title={placeTitle(p)} onClick={() => onOpen(p)}>{placeButton(p)}</LinkButton>
      ))}
    </div>
  );
}

/** Round two hundred and six: the find box shows once the list holds more rows than this (or while something is typed in it). */
export const FIND_FROM = 8;

/** How the find box's words and a row's words are compared: case-blind, with runs of spaces as one. */
const findForm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Round two hundred and six: whether a row is one the find box's words ask for. They are looked for in the row's value as
 * listed, its site and the name of its kind ("card number", "email addresses"), case-blind; an amount row also matches an amount
 * written another way ("€22" finds "EUR 22.00"). A card or routing number is listed masked, so only its site and kind find it,
 * never a digit. Empty words match every row. Pure.
 */
export function keptMatches(e: StainKept, words: string): boolean {
  const want = findForm(words);
  if (!want) return true;
  const masked = e.kind === "card" || e.kind === "routing";
  const said = [e.site, KIND_NAMES[e.kind].one, KIND_NAMES[e.kind].many, masked ? "" : keptTitle(e)];
  if (said.some((s) => findForm(s).includes(want))) return true;
  if (e.kind !== "amount" || e.display === null) return false;
  const asked = amountOf(words);
  const shown = amountOf(e.display);
  return !!asked && !!shown && sameAmount(shown, asked);
}

/** Round two hundred and six: what the line under the find box says while words are typed in it. */
export function keptFoundSaid(shown: number, of: number, words: string): string {
  if (shown === 0) return `Nothing kept from web pages matches “${words.trim()}”. Clear the search to see all ${of}.`;
  return shown === of ? `All ${of} match.` : `${shown} of ${of} match.`;
}

/** Round two hundred and six: the line Forget all's confirm starts with while the find box hides some rows. */
export const forgetAllFoundSaid = (all: number, shown: number): string =>
  `This forgets all ${all}, not only the ${shown} that match the search.`;

/** The entries by site, in the order the host gave them (by site, then the latest seen first). */
export function keptBySite(entries: readonly StainKept[]): [string, StainKept[]][] {
  const out = new Map<string, StainKept[]>();
  for (const e of entries) {
    const list = out.get(e.site);
    if (list) list.push(e);
    else out.set(e.site, [e]);
  }
  return [...out];
}

/**
 * The sheet itself: entries by site, Forget on each row, and Forget all behind a confirm. `scrim`: dim what is under it and
 * close on a press there (over an approval card, so nothing on the card can be pressed while the sheet is up).
 */
export function StainKeptSheet({ onClose, scrim = false, focus, labOn = stainLabOn, places, openPlace = openStainPlace, placesAgain }: {
  onClose: () => void; scrim?: boolean; focus?: { value: string; origin: string }; labOn?: () => Promise<boolean>;
  /** Round one hundred and seven: reads which notes and files each value went into; absent (a card), none are shown. */
  places?: (asks: readonly PlacesAsk[], labOnNow: () => Promise<boolean>) => Promise<Map<string, StainPlace[]>>;
  /**
   * Round one hundred and forty-nine (in place of round one hundred and forty's Trash-only ask): asks the Agent's places again
   * for the values asked about when the view comes back (`rereadStainPlaces`); undefined leaves them as they are. Absent,
   * nothing is asked again.
   */
  placesAgain?: (asks: readonly PlacesAsk[], labOnNow: () => Promise<boolean>) => Promise<Map<string, StainPlace[]> | undefined>;
  /** Opens a note or file; true when it opened. */
  openPlace?: (p: StainPlace) => boolean;
}) {
  const load = useLoad(() => api.stainKept().then((l) => (l ? keptAsListed(l) : l)), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState("");
  const list: StainKeptList = load.data ?? { entries: [], more: 0 };
  const now = Date.now();
  // Round two hundred and six: the find box's words, kept for this showing only. Once the list is long it narrows the rows shown
  // to those the words ask for (`keptMatches`); the box stays while words are typed, and goes with the last row.
  const [words, setWords] = useState("");
  const finding = list.entries.length > 0 && (list.entries.length > FIND_FROM || words !== "");
  const shownEntries = finding ? list.entries.filter((e) => keptMatches(e, words)) : list.entries;
  const filtered = finding && words.trim() !== "";
  const bySite = keptBySite(shownEntries);
  // Where the keyboard goes after a forget: the `at`-th row's Forget, or the sheet's Close when `at` is below 0; "mark" is
  // Forget this value, "undo" its Undo, "row" the pressed value's row (each else Close). A passive effect, so it runs after the confirm's own
  // focus restore (to the Forget all a confirmed forget has just disabled) and after a busy button is enabled again.
  const box = useRef<HTMLDivElement>(null);
  // A value forgotten leaves and the ones under it close up; Undo brings it back into its place. The site above the rows is not one.
  useRowMotion(box, load.data ? bySite.flatMap(([, rows]) => rows.map((e) => e.id)) : undefined, { view: words, selector: "[data-stain-site] > :not(:first-child)" });
  const findBox = useRef<HTMLDivElement>(null);
  useSlashFind(findBox, () => confirming); // "/" jumps to the find box, unless the Forget all question is up
  // Round two hundred and six: "find" is the find box.
  type FocusAt = number | "mark" | "undo" | "row" | "kept-undo" | "find";
  const [focusReq, setFocusReq] = useState<{ n: number; at: FocusAt }>({ n: 0, at: -1 });
  const askFocus = (at: FocusAt) => setFocusReq((x) => ({ n: x.n + 1, at }));
  useEffect(() => {
    if (!focusReq.n) return;
    const el = box.current;
    const at = focusReq.at;
    const target = at === "mark" ? el?.querySelector<HTMLElement>("button.stain-forget-mark")
      : at === "undo" ? el?.querySelector<HTMLElement>("button.stain-undo-mark")
      : at === "kept-undo" ? el?.querySelector<HTMLElement>("button.stain-undo-kept")
      : at === "row" ? el?.querySelector<HTMLElement>("[data-stain-row]")
      : at === "find" ? el?.querySelector<HTMLElement>("[data-stain-kept-find] input")
      : at >= 0 ? el?.querySelectorAll<HTMLButtonElement>("button.stain-forget")[at] : undefined;
    // Round two hundred and six: where what was asked for is not shown (the find box hides it), the find box, else Close.
    const find = at !== -1 && at !== "find" ? el?.querySelector<HTMLElement>("[data-stain-kept-find] input") : undefined;
    (target ?? find ?? el?.closest(".mini-sheet")?.querySelector<HTMLButtonElement>("button.stain-kept-close"))?.focus();
  }, [focusReq.n]);

  // A press on a mark: once the list is here, its value's row is scrolled to, highlighted and focused (the row, not its
  // Forget, so a second press of the key that opened the sheet forgets nothing). Not in the list: the status line says so.
  const [focusId, setFocusId] = useState<string | undefined>();
  // The pressed value, while "Forget this value" is offered for it; `listed` when the list has its row.
  const [mark, setMark] = useState<{ value: string; origin: string; listed: boolean } | undefined>();
  // Round ninety-five: after Forget this value went through, the Undo that takes its place, with the id the Agent answered.
  // `over`: its 10 seconds are up, so it goes as soon as it no longer has the keyboard.
  const [undo, setUndo] = useState<{ id: string; value: string; origin: string; listed: boolean; n: number; over?: true } | undefined>();
  const undoN = useRef(0);
  useEffect(() => {
    if (!undo || undo.over) return;
    const t = setTimeout(() => {
      const held = document.activeElement?.classList.contains("stain-undo-mark") && box.current?.contains(document.activeElement);
      setUndo((u) => (u && u.n === undo.n ? (held ? { ...u, over: true } : undefined) : u));
    }, MARK_UNDO_MS);
    return () => clearTimeout(t);
  }, [undo?.n, undo?.over]);
  // Round one hundred and ninety-one: after a row's Forget or Forget all went through, its Undo, with Mini's own record's id and
  // the Agent's (still on its way: it was not waited for). `over`: its 10 seconds are up, so it goes once it loses the keyboard.
  // Round one hundred and ninety-seven: `mark`, the Forget this value that forget took away, offered again once Undo went through.
  const [keptUndo, setKeptUndo] = useState<{
    id: string; agent: Promise<string | undefined>; what: StainKept | "all"; mark?: { value: string; origin: string; listed: boolean }; n: number; over?: true;
  } | undefined>();
  useEffect(() => {
    if (!keptUndo || keptUndo.over) return;
    const t = setTimeout(() => {
      const held = document.activeElement?.classList.contains("stain-undo-kept") && box.current?.contains(document.activeElement);
      setKeptUndo((u) => (u && u.n === keptUndo.n ? (held ? { ...u, over: true } : undefined) : u));
    }, KEPT_UNDO_MS);
    return () => clearTimeout(t);
  }, [keptUndo?.n, keptUndo?.over]);
  const focusDone = useRef(false);
  useEffect(() => {
    if (!focus || focusDone.current || !load.data) return;
    focusDone.current = true;
    const row = keptRowFor(load.data.entries, focus);
    setMark({ value: focus.value, origin: focus.origin, listed: !!row });
    if (!row) { setSaid(notKeptSaid(focus.origin)); return; }
    setFocusId(row.id);
  }, [load.data]);
  // Round one hundred and seven: once the list is here, ask once which notes and files each row's value (the pressed one too)
  // went into. A Forget takes that value's places away; an Undo that brought the pressed value back asks for it again.
  const [placesBy, setPlacesBy] = useState<ReadonlyMap<string, readonly StainPlace[]>>(new Map());
  const placesAsked = useRef(false);
  // Round one hundred and forty: when the places were last asked (a read, or the view coming back).
  const placesAskedAt = useRef(0);
  // Round one hundred and forty-nine: the values the sheet asked about (the first read, an Undo's read), less those forgotten
  // since, by `placesKey`; each ask's number; and, by value, the number of the latest ask whose answer shows or of the Forget
  // since (`forgotAll` for Forget all). An answer is laid only over values no later ask or Forget has touched.
  const askedFor = useRef(new Map<string, PlacesAsk>());
  const askN = useRef(0);
  const settled = useRef(new Map<string, number>());
  const forgotAll = useRef(0);
  const fresh = (key: string, n: number) => Math.max(settled.current.get(key) ?? 0, forgotAll.current) <= n;
  const askPlaces = (asks: readonly PlacesAsk[]) => {
    if (!places || !asks.length) return;
    placesAskedAt.current = Date.now();
    const n = ++askN.current;
    for (const a of asks) askedFor.current.set(placesKey(a.value, a.origin), { value: a.value, origin: a.origin });
    void places(asks, labOn).then((got) => {
      const keys = asks.map((a) => placesKey(a.value, a.origin)).filter((k) => fresh(k, n));
      for (const k of keys) settled.current.set(k, n);
      if (!keys.length) return;
      setPlacesBy((cur) => {
        const next = new Map(cur);
        for (const k of keys) {
          next.delete(k);
          const v = got.get(k);
          if (v) next.set(k, v);
        }
        return next;
      });
    }, () => {});
  };
  useEffect(() => {
    if (!places || placesAsked.current || !load.data) return;
    placesAsked.current = true;
    const pressedRow = focus ? keptRowFor(load.data.entries, focus)?.id : undefined;
    const rows = load.data.entries.map((e) => {
      const value = markValueOf(e, focus, pressedRow);
      return value ? { value, origin: e.site } : undefined;
    });
    askPlaces(placesAsks([focus, ...rows]));
  }, [load.data]);
  // Round one hundred and forty-nine (round one hundred and forty's Trash-only ask replaced): when the view comes back while
  // the sheet has values asked about, the Agent's places are asked again for them (one call, then Notes' Trash once on its
  // answer, at most once every PLACES_AGAIN_MS, the sheet's own reads counting), laid over what shows with each place kept
  // where it is. A value forgotten or read again since the ask began keeps what it has now; an answer older than the latest
  // ask is dropped. Focus is never moved, except off an Open that goes (`useOpenFocusKept` below).
  const againWith = useRef({ placesAgain, labOn });
  againWith.current = { placesAgain, labOn };
  useEffect(() => {
    let live = true;
    let asking = 0;
    // Round one hundred and eighty-two: a Forget heard while the view was hidden is owed an ask when it comes back.
    let owed = false;
    const askAgain = () => {
      const { placesAgain: ask, labOn: labOnNow } = againWith.current;
      const asks = [...askedFor.current.values()];
      owed = false;
      if (!ask || !asks.length) return;
      placesAskedAt.current = Date.now();
      const n = ++askN.current;
      const mine = ++asking;
      ask(asks, labOnNow).then((got) => {
        if (!live || mine !== asking || !got) return;
        const keys = asks.map((a) => placesKey(a.value, a.origin)).filter((k) => fresh(k, n));
        for (const k of keys) settled.current.set(k, n);
        if (!keys.length) return;
        setPlacesBy((cur) => {
          const shown = new Map(keys.flatMap((k) => { const v = cur.get(k); return v ? [[k, v] as const] : []; }));
          const now = new Map(keys.flatMap((k) => { const v = got.get(k); return v ? [[k, v] as const] : []; }));
          // Round one hundred and sixty-four: an answer with no places at all takes the last places of the values that showed
          // some away (`keepShownOrder` alone leaves them), so each shows as a fresh open with none would.
          const laid = now.size ? keepShownOrder(shown, now) : shown.size ? new Map<string, readonly StainPlace[]>() : shown;
          if (!laid || laid === shown) return cur;
          const next = new Map(cur);
          for (const k of keys) next.delete(k);
          for (const [k, v] of laid) next.set(k, v);
          return next;
        });
      }, () => { /* the Agent or Notes is away: the places stay as they are */ });
    };
    const back = () => {
      if (document.visibilityState === "hidden") return;
      if (!owed && Date.now() - placesAskedAt.current < PLACES_AGAIN_MS) return;
      askAgain();
    };
    // Round one hundred and eighty-two: a Forget that went through (the Agent's memory sheet's word through Mini's window, or
    // one in this sheet) asks again at once, gathered so a burst asks once; while hidden, once the view comes back.
    let gather: ReturnType<typeof setTimeout> | undefined;
    const forgot = () => {
      if (!againWith.current.placesAgain) return;
      if (gather !== undefined) clearTimeout(gather);
      gather = setTimeout(() => {
        gather = undefined;
        if (!live) return;
        if (document.visibilityState === "hidden") { owed = true; return; }
        askAgain();
      }, PLACES_FORGOT_MS);
    };
    const stopForgot = onStainForgot(forgot);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      live = false;
      if (gather !== undefined) clearTimeout(gather);
      stopForgot();
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, []);
  // Round one hundred and forty-nine: where the places asked again take away the Open the keyboard was on, it goes to the first
  // Open left in that line, or to the list (it takes focus from script only).
  useOpenFocusKept(box, "button.stain-open-place", placesBy, "[data-stain-places]");
  const dropPlaces = (value: string | undefined, origin: string) => {
    if (!value) return;
    const key = placesKey(value, origin);
    askedFor.current.delete(key);
    settled.current.set(key, ++askN.current);
    setPlacesBy((cur) => {
      if (!cur.has(key)) return cur;
      const next = new Map(cur);
      next.delete(key);
      return next;
    });
  };
  const onOpenPlace = (p: StainPlace) => {
    if (busy) return;
    // A note in Trash is not opened: the status line says where it is, and the keyboard stays on the button.
    if (p.app === "notes" && p.trashed) { setError(undefined); setSaid(placeTrashSaid(p)); return; }
    if (openPlace(p)) { onClose(); return; }
    setError(undefined);
    setSaid(placeFailedSaid(p));
  };

  useEffect(() => {
    if (!focusId) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-stain-row="${CSS.escape(focusId)}"]`);
    el?.scrollIntoView?.({ block: "nearest" });
    el?.focus();
  }, [focusId]);

  const forget = async (which: StainKept | "all") => {
    if (busy) return;
    // The row's place in the sheet's own order (by site), taken before the list changes.
    const at = which === "all" ? -1 : bySite.flatMap(([, rows]) => rows).findIndex((e) => e.id === which.id);
    setBusy(true);
    setError(undefined);
    try {
      const done = await api.forgetStainKept(which === "all" ? "all" : { id: which.id });
      // The marks come from the Agent's kept list: ask it to forget the value (or, for all, every value of this workspace)
      // too, then the relay asks again. Not awaited, and its failure is not shown: what the sheet forgot stands either way.
      const agent = which === "all" ? forgetAllMarksThenTell() : forgetMarkThenTell(markValueOf(which, focus, focusId), which.site);
      // That Forget already asked the Agent for the pressed value: Forget this value is not offered beside it any more, and
      // an Undo of an earlier Forget this value goes, since the value is forgotten again.
      const tookMark = which === "all" || which.id === focusId ? mark : undefined;
      if (which === "all" || which.id === focusId) { setMark(undefined); setUndo(undefined); }
      // Round one hundred and ninety-one: its own Undo, when Mini's record kept it for one, takes the place of any earlier
      // Undo (only the latest forget is kept).
      const keptId = keptUndoIdOf(done);
      if (keptId) setUndo(undefined);
      setKeptUndo(keptId ? { id: keptId, agent, what: which, mark: tookMark, n: ++undoN.current } : undefined);
      // The Agent was asked to forget the value too, so its notes and files are no longer offered.
      if (which === "all") {
        askedFor.current.clear();
        forgotAll.current = ++askN.current;
        setPlacesBy(new Map());
      }
      else dropPlaces(markValueOf(which, focus, focusId), which.site);
      if (which === "all") {
        load.set({ entries: [], more: 0 });
        setWords("");
        setSaid("Forgot everything kept from web pages.");
        // Round two hundred: nothing is left, so the keyboard goes to the Undo just offered, else Close.
        askFocus(keptId ? "kept-undo" : -1);
      } else {
        const entries = list.entries.filter((e) => e.id !== which.id);
        load.set({ ...list, entries });
        setSaid(forgotSaid(which, entries.length + list.more));
        // The next row's Forget takes this one's place; after the last, the one before; with none left, the Undo just
        // offered (round two hundred), else Close. Round two hundred and six: counted among the rows the find box shows; with
        // rows left that it hides, the Undo just offered, else the find box.
        const shownLeft = finding ? entries.filter((e) => keptMatches(e, words)).length : entries.length;
        askFocus(entries.length === 0 ? (keptId ? "kept-undo" : -1) : shownLeft === 0 ? (keptId ? "kept-undo" : "find") : Math.min(at, shownLeft - 1));
      }
      setConfirming(false);
    } catch (e) {
      setError(`${which === "all" ? "Nothing was forgotten." : "It was not forgotten."} ${humanError(e)}`);
      if (which !== "all") askFocus(at);
    } finally {
      setBusy(false);
    }
  };

  // Forget this value: the marks come from the Agent's kept list, so only the Agent is asked, and only with the lab on; the
  // relay asks again only once it went through. A listed row stays (what the Agent read), with the keyboard on it.
  const forgetMark = async () => {
    if (busy || !mark) return;
    setBusy(true);
    setError(undefined);
    try {
      const done = await forgetValueMarks(mark.value, mark.origin, labOn);
      if (done === "off") {
        setMark(undefined);
        setSaid(markLabOffSaid);
        askFocus(-1);
        return;
      }
      setMark(undefined);
      dropPlaces(mark.value, mark.origin);
      setSaid(markForgotSaid(mark.origin, mark.listed));
      // Undo takes its place, with the keyboard on it; with no id from the Agent there is nothing to undo.
      if (done.undo) {
        setKeptUndo(undefined);
        setUndo({ id: done.undo, ...mark, n: ++undoN.current });
        askFocus("undo");
      } else askFocus(mark.listed ? "row" : -1);
    } catch (e) {
      setError(`It was not forgotten. ${humanError(e)}`);
      askFocus("mark");
    } finally {
      setBusy(false);
    }
  };

  // Undo: only the Agent is asked, with the lab on, and the relay asks again only once the value is back. Forget this value
  // is offered again in its place, with the keyboard on it.
  const undoMark = async () => {
    if (busy || !undo) return;
    setBusy(true);
    setError(undefined);
    const was = undo;
    try {
      const done = await restoreValueMarks(was.id, labOn);
      setUndo(undefined);
      if (done === "back") {
        setMark({ value: was.value, origin: was.origin, listed: was.listed });
        askPlaces([{ value: was.value, origin: was.origin }]);
        setSaid(markBackSaid(was.origin));
        askFocus("mark");
        return;
      }
      setSaid(done === "off" ? markUndoLabOffSaid : markGoneSaid);
      askFocus(was.listed ? "row" : -1);
    } catch (e) {
      setError(`It was not marked again. ${humanError(e)}`);
      askFocus("undo");
    } finally {
      setBusy(false);
    }
  };
  // Undo whose time is up goes once the keyboard leaves it (never from under it).
  const undoBlur = () => { if (undo?.over && !busy) setUndo(undefined); };

  // Round one hundred and ninety-one, Undo of a row's Forget or Forget all: Mini's own record is asked, with the lab on, then
  // the Agent for its marks; the rows come back from a fresh read, with the keyboard on the row's Forget (the first row's
  // after Forget all), and their notes and files are asked again.
  const undoKept = async () => {
    if (busy || !keptUndo) return;
    setBusy(true);
    setError(undefined);
    const was = keptUndo;
    try {
      const done = await restoreKeptThenTell(was.id, was.agent, labOn);
      setKeptUndo(undefined);
      if (typeof done !== "number") {
        setSaid(done === "off" ? keptUndoLabOffSaid : keptGoneSaid(was.what));
        askFocus(shownEntries.length ? 0 : finding ? "find" : -1);
        return;
      }
      const fresh = await api.stainKept().then((l) => (l ? keptAsListed(l) : l)).catch(() => null);
      const got = fresh ?? list;
      if (fresh) load.set(fresh);
      const left = got.entries.length + got.more;
      setSaid(was.what === "all" ? keptBackAllSaid(left) : keptBackSaid(was.what, left));
      const one = was.what === "all" ? undefined : was.what.id;
      // Round two hundred and six: a row brought back that the find box's words no longer ask for clears them, so the person
      // sees it come back; otherwise the rows shown stay narrowed.
      const backRow = one === undefined ? undefined : got.entries.find((e) => e.id === one);
      const keepWords = !backRow || keptMatches(backRow, words);
      if (!keepWords) setWords("");
      const order = keptBySite(keepWords ? got.entries.filter((e) => keptMatches(e, words)) : got.entries).flatMap(([, rows]) => rows);
      const back = one === undefined ? keptBySite(got.entries).flatMap(([, rows]) => rows) : got.entries.filter((e) => e.id === one);
      const at = one === undefined ? 0 : order.findIndex((e) => e.id === one);
      askFocus(order.length ? Math.max(at, 0) : -1);
      // Round one hundred and ninety-seven: the Forget this value that forget took away is offered again, for a listed value
      // only once its row is back in the list read again.
      const pressed = was.mark && focus ? keptRowFor(got.entries, focus) : undefined;
      const markBack = was.mark && (pressed || !was.mark.listed) ? { ...was.mark, listed: !!pressed } : undefined;
      if (markBack) setMark(markBack);
      askPlaces(placesAsks([
        markBack && !pressed ? { value: markBack.value, origin: markBack.origin } : undefined,
        ...back.map((e) => {
          const value = markValueOf(e, focus, focusId);
          return value ? { value, origin: e.site } : undefined;
        }),
      ]));
    } catch (e) {
      setError(`${was.what === "all" ? "Nothing was" : "It was not"} kept again. ${humanError(e)}`);
      askFocus("kept-undo");
    } finally {
      setBusy(false);
    }
  };
  const keptUndoBlur = () => { if (keptUndo?.over && !busy) setKeptUndo(undefined); };

  const empty = !load.loading && !load.error && list.entries.length === 0;
  return (
    <>
      <Sheet title="What Mini kept from web pages" label="What Mini kept from web pages" onClose={onClose} scrim={scrim}
        sub="What the Agent read on web pages in the last day. A request that sends one of these on says which page it came from."
        footer={<>
          <Button class="stain-kept-close" onClick={onClose}>Close</Button>
          <Button kind="danger" disabled={busy || list.entries.length === 0} onClick={() => setConfirming(true)}>Forget all</Button>
        </>}>
        <div ref={box} data-stain-kept tabIndex={-1} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", outline: "none" }}>
          {load.loading && !load.data && <div class="muted" role="status">Loading…</div>}
          {load.error && <ErrorNote error={load.error} />}
          {empty && <Empty icon="shield" title="Nothing kept from web pages" sub="When the Agent reads a web page, its addresses, amounts and numbers show here for a day." />}
          {finding && (
            <div role="search" data-stain-kept-find ref={findBox} onKeyDown={(e) => { if (e.key === "Escape" && words !== "" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); e.stopPropagation(); setWords(""); } }}>
              <Field type="search" icon="search" ariaLabel="Find a value or site" placeholder="Find a value or site" value={words} onInput={setWords}
                trailing={words === "" ? <span class="muted" title="Press / to search" aria-hidden="true" style={{ display: "inline-flex", pointerEvents: "none" }}><Kbd>/</Kbd></span> : <LinkButton tone="muted" size="sm" class="stain-find-clear" label="Clear the search" onClick={() => { setWords(""); askFocus("find"); }}>Clear</LinkButton>} />
              {filtered && <div class="muted" role="status" data-stain-kept-found>{keptFoundSaid(shownEntries.length, list.entries.length, words)}</div>}
            </div>
          )}
          {bySite.map(([site, rows]) => (
            <section key={site} aria-label={site} data-stain-site={site}>
              <Cap>{site}</Cap>
              {rows.map((e) => {
                const row = <ListRow key={e.id} title={keptTitle(e)} sub={keptSub(e, now)} selected={e.id === focusId}
                  right={<Button size="sm" class="stain-forget" disabled={busy} label={`Forget ${keptSpoken(e)}`} onClick={() => void forget(e)}>Forget</Button>} />;
                const value = markValueOf(e, focus, focusId);
                const at = value ? placesBy.get(placesKey(value, e.site)) : undefined;
                const opens = at && <PlacesLine places={at} busy={busy} onOpen={onOpenPlace} />;
                // The row a mark was pressed for: focusable so the keyboard lands on it (its words are read), and the current one.
                if (e.id === focusId) return <div key={e.id} data-stain-row={e.id} tabIndex={-1} aria-current="true">{row}{opens}</div>;
                return opens ? <div key={e.id}>{row}{opens}</div> : row;
              })}
            </section>
          ))}
          {list.more > 0 && <div class="muted">And {list.more} more not shown. Forget all forgets them too.</div>}
          {error && !confirming && <ErrorNote error={error} />}
          <div role="status" class="muted" data-stain-kept-said>{said}</div>
          {keptUndo && (
            <div data-stain-kept-undo onFocusOut={keptUndoBlur}>
              <LinkButton tone="muted" size="sm" class="stain-undo-kept" disabled={busy} label={keptUndoLabel(keptUndo.what)} onClick={() => void undoKept()}>Undo</LinkButton>
            </div>
          )}
          {focus && !list.entries.some((e) => e.id === focusId) && placesBy.get(placesKey(focus.value, focus.origin)) && (
            <PlacesLine places={placesBy.get(placesKey(focus.value, focus.origin)) ?? []} busy={busy} onOpen={onOpenPlace} />
          )}
          {mark && (
            <div data-stain-mark-forget>
              <LinkButton tone="muted" size="sm" class="stain-forget-mark" disabled={busy} label={`Forget this value from ${mark.origin} in notes and files`} onClick={() => void forgetMark()}>Forget this value</LinkButton>
            </div>
          )}
          {!mark && undo && (
            <div data-stain-mark-undo onFocusOut={undoBlur}>
              <LinkButton tone="muted" size="sm" class="stain-undo-mark" disabled={busy} label={`Undo: mark this value from ${undo.origin} again in notes and files`} onClick={() => void undoMark()}>Undo</LinkButton>
            </div>
          )}
        </div>
      </Sheet>
      {confirming && (
        <ConfirmDialog title="Forget everything kept from web pages?" danger confirm="Forget all" busy={busy} error={error}
          sub={`${filtered && shownEntries.length < list.entries.length ? `${forgetAllFoundSaid(list.entries.length + list.more, shownEntries.length)} ` : ""}Mini's own record forgets them, and their marks in notes and files go too. The Agent still marks values its chats read on a page. You can undo it right after.`}
          onConfirm={() => void forget("all")} onClose={() => { setConfirming(false); setError(undefined); }} />
      )}
    </>
  );
}

/**
 * The button that opens the sheet, and the sheet while it is open. `quiet`: the kit's muted link-style button, so on a card
 * it reads as a way to look, not a choice beside Allow once and Don't allow. `onClose` runs once the sheet has closed.
 *
 * On a card the sheet and its confirm are drawn in the kit's overlay root (`Portal`), in a layer over the whole window
 * (`.ac-kept-layer`, frame/approvalCard.css). Inside the review dialog they would be placed and cut by it: the dialog is
 * transformed and clips (`.mini-dialog`, kit tokens.css), so the confirm's fixed scrim and box would take the dialog as
 * their window, and the card (`.approval-card`, positioned) would be the sheet's box. Focus still works as in place: the
 * layer on top keeps Tab and takes Escape (`useFocusScope`), and each gives the focus back to its opener as it closes.
 */
function KeptOpener({ quiet, onClose }: { quiet: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); onClose?.(); };
  const show = () => setOpen(true);
  return (
    <div data-stain-kept-opener={quiet ? "card" : "labs"} style={quiet ? undefined : { margin: "0 0 var(--sp-25)" }}>
      {quiet
        ? <LinkButton tone="muted" size="sm" icon="eye" haspopup="dialog" expanded={open} onClick={show}>See what Mini kept from web pages</LinkButton>
        : <Button size="sm" icon="eye" haspopup="dialog" expanded={open} onClick={show}>See what Mini kept from web pages</Button>}
      {quiet
        ? <Portal><div class="ac-kept-layer">{open && <StainKeptSheet scrim onClose={close} />}</div></Portal>
        : open && <StainKeptSheet onClose={close} places={readStainPlaces} placesAgain={rereadStainPlaces} />}
    </div>
  );
}

/** The row under the Stain lab that opens the sheet. */
export function StainKeptOpener() {
  return <KeptOpener quiet={false} />;
}

/**
 * The same sheet from a stained approval card (frame/ApprovalCard.tsx), under its "Marked:" lines: a quiet button that opens
 * it over the card. Opening, forgetting and closing decide nothing on the card. `onClose` runs once the sheet has closed.
 */
export function StainKeptCardOpener({ onClose }: { onClose?: () => void }) {
  return <KeptOpener quiet onClose={onClose} />;
}

/**
 * The sheet a press on a mark in a Notes or Editor Preview opened (frame/stainNotes.ts checked the press), over the window,
 * focused on that value. Mounted by the window's overlays while an ask is open (frame/FrameOverlays.tsx).
 */
export function StainKeptAskSheet() {
  const ask = stainKeptAsk.value;
  if (!ask) return null;
  return <StainKeptSheet key={ask.n} scrim focus={{ value: ask.value, origin: ask.origin }} onClose={closeStainKept} places={readStainPlaces} placesAgain={rereadStainPlaces} />;
}
