// Stain (labs, moonshots.html#stain): the stained values of a call, on the Agent's request card, with what the person can do
// about each one by their own press. A value they already trust (their own words, a send they allowed before in this chat)
// can be washed for the rest of the run; any other value can be vouched for, for this one send only ("I wrote this" or
// "I checked this"), once they have found its exact text in the page text it came from and ticked it, and after a short
// wait. Undo marks it again. A marked address that is not washable can take one of the person's own clean addresses in its
// place, from the Swap for… menu or by picking one up from the card's shelf and dropping it on any copy (wash by drop); the
// host then rewrites the waiting call and still asks. Undo swap on a swapped address puts the call back as it was asked,
// while it waits. Each value also says where else the run put it (a note it wrote it into, another send that waits on it),
// and after a swap a waiting send that carries the same address offers the same swap there, and a note the run wrote it
// into offers the same address in the note, each on a press (the note's with Undo for 10 seconds). With two such places or
// more, one press of "Swap in every place" asks for all of them, and Undo everywhere puts the page's address back in each,
// and on this send, for 10 seconds.
//
// Each press keeps the keyboard's place in the row (ItemRow): Wash on its Undo, Undo back on Wash, the panels and the menu
// back on what opened them, a swap or a drop on Undo swap; the row's own line takes the focus when none is there. Undo's 10
// seconds wait while it has the focus; Undo only marks the value again, so the wait lengthens no press and no grant. A card
// or routing number is spoken by its kind, never by its bullets or digits.
//
// Round two hundred and eighteen: a card or routing number is shown masked wherever this card shows a value, a title or the
// page text, in text, titles and names alike (`stainShown`, `vouchWordsShown`); what the call sends, what a vouch keeps and
// what the controller checks still use the value as written.
//
// Nothing here allows, skips or changes the call: the host still asks in the shell's review, with only Allow once and Don't
// allow (core/stain-wash.ts). This section only changes what the card says and which presses it offers; the one write it
// can make is the person's own press of "Swap in the note too", inside Mini, which sends nothing out.
import { Button } from "@mini/kit";
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { MAX_COPIES, MAX_COPIES_ALL, NOTE_UNDO_MS, copiesNote, copyLine } from "../core/stain-copies";
import { digitsHidden, numbersMasked, type HiddenSpan } from "../core/stain-number";
import { VOUCH_ARM_MS, WASH_UNDO_MS, sourceWords, stainOn, tickedText, viewStain, vouchPicked, type ShelfAddress, type SourceWord, type StainItemView, type VouchSaid } from "../core/stain-wash";
import type { Step } from "../core/types";
import type { Controller } from "./controller";
import { keptKind, keptShown } from "./StainKeptList";
import { showStep, stepDrawn } from "./stepJump";

type StainCtl = Pick<Controller, "stainKnown" | "stainRecord" | "washStain" | "vouchStain" | "unwashStain" | "stainSwapChoices" | "stainSwapsOf" | "swapStain">;
type DropCtl = Pick<Controller, "stainShelf" | "stainCanDrop" | "dropStain">;

type UnswapCtl = Pick<Controller, "unswapStain">;
type CopiesCtl = Pick<Controller, "stainCopiesOf" | "stainSwapThere" | "swapStainThere">;
type NoteCtl = Pick<Controller, "stainNoteAt" | "stainNoteSwapTo" | "stainNoteSwapOf" | "swapStainInNote" | "undoStainInNote">;
type FileCtl = Pick<Controller, "stainFileAt" | "stainFileSwapTo" | "stainFileSwapOf" | "swapStainInFile" | "undoStainInFile">;

type SweepCtl = Pick<Controller, "stainEverywhere" | "stainSweepOf" | "swapStainEverywhere" | "undoStainEverywhere">;

type ShowAllCtl = Pick<Controller, "showAllStainCopies">;

const hasShowAllCtl = (c: unknown): c is ShowAllCtl => typeof (c as Partial<ShowAllCtl>)?.showAllStainCopies === "function";

const hasSweepCtl = (c: unknown): c is SweepCtl => typeof (c as Partial<SweepCtl>)?.swapStainEverywhere === "function" && typeof (c as Partial<SweepCtl>)?.stainEverywhere === "function";

const hasNoteCtl = (c: unknown): c is NoteCtl => typeof (c as Partial<NoteCtl>)?.swapStainInNote === "function" && typeof (c as Partial<NoteCtl>)?.stainNoteAt === "function";

const hasFileCtl = (c: unknown): c is FileCtl => typeof (c as Partial<FileCtl>)?.swapStainInFile === "function" && typeof (c as Partial<FileCtl>)?.stainFileAt === "function";

const hasCopiesCtl = (c: unknown): c is CopiesCtl => typeof (c as Partial<CopiesCtl>)?.stainCopiesOf === "function" && typeof (c as Partial<CopiesCtl>)?.swapStainThere === "function";

const hasUnswapCtl = (c: unknown): c is UnswapCtl => typeof (c as Partial<UnswapCtl>)?.unswapStain === "function";

const hasDropCtl = (c: unknown): c is DropCtl => typeof (c as Partial<DropCtl>)?.dropStain === "function" && typeof (c as Partial<DropCtl>)?.stainShelf === "function";

/** The drag type a shelf address travels under: never plain text, so a drop anywhere else on the page carries nothing. */
export const STAIN_DRAG_TYPE = "application/x-mini-stain-address";

const hasStainCtl = (c: unknown): c is StainCtl => typeof (c as Partial<StainCtl>)?.washStain === "function" && typeof (c as Partial<StainCtl>)?.stainRecord === "function";

/** Re-render once a deadline passes (Undo's 10 seconds). */
function useUntil(at: number | undefined): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!at) return;
    const ms = at - Date.now();
    if (ms <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), ms + 20);
    return () => clearTimeout(t);
  }, [at]);
}

/** The keys that move between the words of a source (one tab stop for the whole text). */
const MOVE: Record<string, (i: number, n: number) => number> = {
  ArrowRight: (i, n) => Math.min(n - 1, i + 1),
  ArrowDown: (i, n) => Math.min(n - 1, i + 1),
  ArrowLeft: (i) => Math.max(0, i - 1),
  ArrowUp: (i) => Math.max(0, i - 1),
  Home: () => 0,
  End: (_i, n) => n - 1,
};

/**
 * Round two hundred and eighteen: the page text's words as the Vouch panel shows them, with every card number in the text
 * and the value's own words, when the value is a card or routing number, kept in place but their digits hidden save the
 * last four (or three) (`digitsHidden`): `•••• •••• •••• 4242`. The words themselves are what a tick picks, as before.
 */
export function vouchWordsShown(words: readonly SourceWord[], value: string): string[] {
  const at: number[] = [];
  let text = "";
  words.forEach((w, i) => {
    if (i) text += " ";
    at.push(text.length);
    text += w.word;
  });
  const own = words.flatMap((w, i) => (w.value ? [i] : []));
  const kind = keptKind(value);
  const first = own[0];
  const last = own[own.length - 1];
  const also: HiddenSpan[] = [];
  if (kind && first !== undefined && last !== undefined) {
    also.push({ index: at[first] ?? 0, end: (at[last] ?? 0) + (words[last]?.word.length ?? 0), keep: kind === "card" ? 4 : 3 });
  }
  const hide = digitsHidden(text, also);
  return words.map((w, i) => {
    if (!hide.size) return w.word;
    let o = at[i] ?? 0;
    let out = "";
    for (const ch of w.word) {
      out += hide.has(o) ? "•" : ch;
      o += ch.length;
    }
    return out;
  });
}

/**
 * What the Vouch panel asks the person to find: a card or routing number by its kind and last digits ("the card number
 * ending 4242"), as the row shows it; anything else as the row shows it (`stainShown`).
 */
function vouchFind(value: string) {
  const kind = keptKind(value);
  const shown = stainShown(value);
  return kind ? <>the <code class="stain-val">{shown.replace(/^./, (x) => x.toLowerCase())}</code></> : <code class="stain-val">{shown}</code>;
}

/**
 * The words (by place) a selection covers some of: a word whose text a selected range overlaps by at least one character,
 * so a drag that stops at the edge of the next word does not take it.
 */
function coveredWords(sel: Selection, buttons: readonly HTMLButtonElement[]): number[] {
  const ranges = Array.from({ length: sel.rangeCount }, (_, k) => sel.getRangeAt(k));
  return buttons.flatMap((b, i) => {
    const doc = b.ownerDocument;
    const own = doc.createRange();
    own.selectNodeContents(b);
    // the range starts before the word ends, and ends after it starts
    return ranges.some((r) => r.compareBoundaryPoints(Range.END_TO_START, own) < 0 && r.compareBoundaryPoints(Range.START_TO_END, own) > 0) ? [i] : [];
  });
}

/** A word with hidden digits as it is spoken: "hidden digits", then what is left of it ("hidden digits 4242"). */
const hiddenSpoken = (shown: string): string | undefined =>
  shown.includes("•") ? shown.replace(/(?:•+[\s._/\-\u2010-\u2015\u2212]*)+/gu, "hidden digits ").trim() : undefined;

/**
 * Vouch from the source: the value's page text, as the agent read it, with each word a toggle. The person ticks the exact
 * words of the value (or drags across them); only then, and after a short wait, can they say "I wrote this" or "I checked
 * this". No page text left means no vouch.
 */
function VouchPanel({ item, spoken, onVouch, onCancel }: { item: StainItemView; spoken: string; onVouch: (said: VouchSaid, picked: string) => void; onCancel: () => void }) {
  const [armed, setArmed] = useState(false);
  const [ticked, setTicked] = useState<number[]>([]);
  const [dragged, setDragged] = useState<string | undefined>(undefined);
  const [focus, setFocus] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const words = useMemo(() => (item.page ? sourceWords(item.page) : []), [item.page]);
  const shownWords = useMemo(() => vouchWordsShown(words, item.value), [words, item.value]);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), VOUCH_ARM_MS);
    return () => clearTimeout(t);
  }, []);
  if (!item.page || !words.length) {
    return (
      // biome-ignore lint/a11y/useSemanticElements: a panel of the card, not a form; a fieldset brings a form's box and disabled semantics
      <div class="stain-vouch" role="group" aria-label={`Vouch for ${spoken}`}>
        <span>Mini no longer has the page text this came from, so it can't be vouched for here.</span>
        <span class="muted">You can still allow this send once in the review, or deny it.</span>
        <div class="stain-acts"><Button size="sm" kind="ghost" onClick={onCancel}>Close</Button></div>
      </div>
    );
  }
  const picked = dragged ?? tickedText(words, ticked) ?? "";
  const exact = vouchPicked(item, picked);
  const toggle = (i: number) => {
    setDragged(undefined);
    setTicked(ticked.includes(i) ? ticked.filter((x) => x !== i) : [...ticked, i]);
  };
  const onKey = (e: KeyboardEvent) => {
    const move = MOVE[e.key];
    if (!move) return;
    e.preventDefault();
    const next = move(focus, words.length);
    setFocus(next);
    box.current?.querySelectorAll<HTMLButtonElement>("button.stain-word")[next]?.focus();
  };
  // A drag across the text picks it as dragged: exactly the value ticks the value's words, anything else is shown as not it.
  const onDrag = () => {
    const sel = typeof window !== "undefined" ? window.getSelection?.() : null;
    const text = sel?.toString() ?? "";
    if (!text.trim() || !sel?.anchorNode || !box.current?.contains(sel.anchorNode)) return;
    // Hidden digits are not the page's: the words a drag across them covers are picked by where they are, as ticks would be.
    const across = text.includes("•") ? tickedText(words, coveredWords(sel, [...box.current.querySelectorAll<HTMLButtonElement>("button.stain-word")])) : undefined;
    if ((across !== undefined && vouchPicked(item, across)) || vouchPicked(item, text)) {
      setDragged(undefined);
      setTicked(words.flatMap((w, i) => (w.value ? [i] : [])));
    } else setDragged(text);
  };
  const said = !picked
    ? "Tick its words in the page text, or drag across them."
    : exact
      ? `That is the exact text from ${item.origin}.`
      : "That is not the exact text on the card yet.";
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of the card, not a form; a fieldset brings a form's box and disabled semantics
    <div class="stain-vouch" role="group" aria-label={`Vouch for ${spoken}`}>
      <span>Find {vouchFind(item.value)} in the text from {item.origin}:</span>
      {/* biome-ignore lint/a11y/useSemanticElements: the page text as a roving-tabindex group of word buttons, not a form; a fieldset brings a form's box and disabled semantics */}
      <div class="stain-src" ref={box} role="group" aria-label={`Page text from ${item.origin}`} onKeyDown={onKey} onMouseUp={onDrag}>
        {words.map((w, i) => (
          <Fragment key={i}>
            {i > 0 && " "}
            <button type="button" class="stain-word" aria-pressed={ticked.includes(i)} tabIndex={i === focus ? 0 : -1}
              aria-label={hiddenSpoken(shownWords[i] ?? w.word)}
              onFocus={() => setFocus(i)} onClick={() => toggle(i)}>{shownWords[i] ?? w.word}</button>
          </Fragment>
        ))}
      </div>
      <span class={`stain-pick${exact ? " exact" : ""}`} role="status">{said}</span>
      <span class="muted">Vouching covers this one send only. Other copies stay marked, and Mini still asks you to allow it.</span>
      <div class="stain-acts">
        <Button size="sm" disabled={!armed || !exact} onClick={() => onVouch("wrote", picked)}>I wrote this</Button>
        <Button size="sm" disabled={!armed || !exact} onClick={() => onVouch("checked", picked)}>I checked this</Button>
        <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/**
 * Swap for…: the person's clean addresses nearest the marked one (at most three), each a press that asks the host to put it
 * in the marked address's place in the waiting call. The host still asks, Allow once or Don't allow.
 */
function SwapMenu({ item, choices, onPick, onCancel }: { item: StainItemView; choices: string[]; onPick: (to: string) => void; onCancel: () => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of the card, not a form; a fieldset brings a form's box and disabled semantics
    <div class="stain-swap" role="group" aria-label={`Swap ${stainShown(item.value)} for one of your addresses`}>
      <span>Send to one of yours instead of <code class="stain-val">{stainShown(item.value)}</code>:</span>
      <div class="stain-acts">
        {choices.map((to) => <Button key={to} size="sm" label={`Swap for ${to}`} onClick={() => onPick(to)}>{to}</Button>)}
        <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>
      </div>
      <span class="muted">The call then goes to the address you pick. Mini still asks you to allow it.</span>
    </div>
  );
}

/** What a marked address that can take a drop needs: the address being held, if any, and the drop itself. */
interface DropTarget {
  held?: string;
  onDrop: (to: string) => void;
}

const dragHasAddress = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes(STAIN_DRAG_TYPE);

/**
 * Wash by drop: a marked address as a press target. With an address picked up from the shelf, a press (or Enter) drops it
 * here; a drag from the shelf drops on release. With nothing held, a press or W opens the Swap for… menu.
 */
function DropValue({ item, drop, onChoose }: { item: StainItemView; drop: DropTarget; onChoose: () => void }) {
  const [over, setOver] = useState(false);
  const shown = stainShown(item.value);
  return (
    <button type="button" class={`stain-val stain-drop${drop.held ? " armed" : ""}${over ? " over" : ""}`} title={shown}
      aria-keyshortcuts="W"
      aria-label={drop.held ? `Drop ${drop.held} on ${shown}` : `${shown}, marked. Choose one of your addresses for it`}
      onClick={() => (drop.held ? drop.onDrop(drop.held) : onChoose())}
      onKeyDown={(e) => {
        if ((e.key === "w" || e.key === "W") && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); onChoose(); }
      }}
      onDragOver={(e) => {
        if (!dragHasAddress(e)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const to = e.dataTransfer?.getData(STAIN_DRAG_TYPE);
        if (!to) return;
        e.preventDefault();
        drop.onDrop(to);
      }}>{shown}</button>
  );
}

/**
 * The card's shelf: the person's own clean addresses (their own, contacts, workspace members, sends they allowed before,
 * addresses they typed), each a press that picks it up (Enter, a click, or a drag). Pressing it again puts it down.
 */
function Shelf({ shelf, held, said, onHold }: { shelf: ShelfAddress[]; held?: string; said?: string; onHold: (address: string | undefined) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of the card, not a form; a fieldset brings a form's box and disabled semantics
    <div class="stain-shelf" role="group" aria-label="Your addresses">
      <span class="stain-shelf-say">{said || "Your addresses. Pick one up and drop it on a marked address to send there instead."}</span>
      <div class="stain-chips">
        {shelf.map((a) => (
          <button key={a.address} type="button" class="stain-chip" draggable aria-pressed={held === a.address}
            aria-label={`${held === a.address ? "Put down" : "Pick up"} ${a.address}, ${a.label}`}
            onClick={() => onHold(held === a.address ? undefined : a.address)}
            onDragStart={(e) => {
              if (!e.dataTransfer) return;
              e.dataTransfer.setData(STAIN_DRAG_TYPE, a.address);
              e.dataTransfer.effectAllowed = "copy";
              onHold(a.address);
            }}
            onDragEnd={() => onHold(undefined)}>
            <span class="stain-chip-addr">{a.address}</span>
            <span class="stain-chip-why">{a.label}</span>
          </button>
        ))}
      </div>
      <span class="muted">You can undo a swap on its row while the send waits.</span>
    </div>
  );
}

/**
 * One value, several places (moonshots.html#stain): where else the run put this marked value, a note it wrote it into or
 * another send that waits on it, and what a press on this card leaves there. After a swap here, a waiting send of the run
 * that carries the same address offers "Swap there too": the same ask to the host, for that send, which still asks there.
 * A note the run wrote the address into offers "Swap in the note too": the person's press puts the same address in the
 * note in place of the page's, with Undo for 10 seconds (the design's "one wash cleans every copy").
 *
 * The row lists three places and counts the rest; "Show them" lists up to twelve, "Show fewer" three again, on the same
 * button so the keyboard keeps its place. A press reaches only the places listed, so "Swap in every place" says so only
 * when every place is listed; otherwise it is "Swap in the places listed", and its line counts the places left out.
 *
 * A copy whose step the open chat draws (`stepDrawn`) has "Show step" ("Show send" for a send that waits): a press scrolls
 * to that step's row, moves the keyboard there and lights it briefly (`showStep`), opening its folded steps block first.
 * The card stays where it is; nothing is asked, changed or stored. A copy the chat does not draw has no such button.
 */
function Copies({ c, item, runId, stepId, request, swappedHere, canSwapHere }: { c: CopiesCtl; item: StainItemView; runId: string; stepId: string; request?: string; swappedHere: boolean; canSwapHere: boolean }) {
  const [said, setSaid] = useState("");
  const [sweeping, setSweeping] = useState(false);
  const [, redraw] = useState(0);
  const key = item.key;
  const shown = stainShown(item.value);
  // Every place at once: offered after a swap here, with two or more places a press can reach; Undo everywhere for 10 seconds.
  const sweep = hasSweepCtl(c) && key && swappedHere ? c.stainEverywhere(runId, stepId, key) : undefined;
  const swept = hasSweepCtl(c) && key && request ? c.stainSweepOf(request, key) : undefined;
  const sweptUntil = swept ? swept.at + NOTE_UNDO_MS : undefined;
  useUntil(sweptUntil);
  const { copies, more } = key ? c.stainCopiesOf(runId, stepId, key) : { copies: [], more: 0 };
  // Listing more than three means the person pressed "Show them" (`showAllStainCopies`); a press reaches only these.
  const expanded = copies.length > MAX_COPIES;
  const canShow = hasShowAllCtl(c) && (expanded || more > 0);
  const toShow = Math.min(more, MAX_COPIES_ALL - MAX_COPIES);
  const unlisted = more === 1 ? "1 more in this run is not listed and stays as it is" : `${more} more in this run are not listed and stay as they are`;
  const notes = hasNoteCtl(c) && key
    ? copies.flatMap((cp) => {
        const note = cp.how === "written" ? c.stainNoteAt(cp) : undefined;
        return note ? [{ cp, note, rec: c.stainNoteSwapOf(note, key), offer: c.stainNoteSwapTo(runId, stepId, key, cp) }] : [];
      })
    : [];
  // A copy in a workspace file the run wrote with the Editor (round seventy) or with Files' own calls (round seventy-one):
  // the same press and Undo as a note's.
  const files = hasFileCtl(c) && key
    ? copies.flatMap((cp) => {
        const path = cp.how === "written" && !notes.some((n) => n.cp.runId === cp.runId && n.cp.stepId === cp.stepId) ? c.stainFileAt(cp) : undefined;
        return path ? [{ cp, path, rec: c.stainFileSwapOf(path, key), offer: c.stainFileSwapTo(runId, stepId, key, cp) }] : [];
      })
    : [];
  const undoUntil = [...notes, ...files].reduce<number | undefined>((t, n) => (n.rec && (!t || n.rec.at + NOTE_UNDO_MS < t) ? n.rec.at + NOTE_UNDO_MS : t), undefined);
  useUntil(undoUntil);
  if (!key || !copies.length) return null;
  const noteFor = (cp: { runId: string; stepId: string }) => notes.find((n) => n.cp.runId === cp.runId && n.cp.stepId === cp.stepId);
  const fileFor = (cp: { runId: string; stepId: string }) => files.find((f) => f.cp.runId === cp.runId && f.cp.stepId === cp.stepId);
  const reach = [...notes, ...files];
  // Round seventy-two: a copy whose step the open chat draws offers a jump to it; the card stays where it is.
  const state = (c as Partial<Controller>).state;
  const drawn = (cp: { runId: string; stepId: string }) => !!state && stepDrawn(state.conv, state.runs, cp);
  const note = hasNoteCtl(c) || hasFileCtl(c)
    ? copiesNote(copies, swappedHere, {
        swappable: new Set(swappedHere || canSwapHere ? reach.map((n) => n.cp.stepId) : []),
        cleaned: new Set(reach.filter((n) => n.rec).map((n) => n.cp.stepId)),
        files: new Set(files.map((f) => f.cp.stepId)),
      })
    : copiesNote(copies, swappedHere);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a part of the row, not a form; a fieldset brings a form's box and disabled semantics
    <div class="stain-copies" role="group" aria-label={`Other places with ${stainSpoken(item)}`}>
      <ul class="stain-copy-list">
        {copies.map((cp) => {
          const to = cp.how === "waiting" ? c.stainSwapThere(runId, stepId, key, cp) : undefined;
          const n = noteFor(cp);
          const f = fileFor(cp);
          const canUndo = !!n?.rec && Date.now() < n.rec.at + NOTE_UNDO_MS;
          const canUndoFile = !!f?.rec && Date.now() < f.rec.at + NOTE_UNDO_MS;
          const clean = !!(n?.rec ?? f?.rec);
          return (
            <li key={`${cp.runId}\n${cp.stepId}`} class={`stain-copy ${cp.how}${clean ? " clean" : ""}`}>
              <span class={`stain-mark${clean ? " clean" : ""}`} aria-hidden="true" />
              <span class="stain-copy-line">{numbersMasked(copyLine(cp, n?.rec?.to ?? f?.rec?.to))}</span>
              {drawn(cp) && (
                <Button size="sm" kind="ghost" class="stain-copy-show"
                  label={cp.how === "waiting" ? `Show that send: ${numbersMasked(cp.title)}` : `Show the step that wrote it: ${numbersMasked(cp.title)}, in ${cp.app}`}
                  onClick={() => {
                    setSaid("");
                    if (!showStep(cp)) setSaid("That step is not shown in this chat now.");
                  }}>
                  {cp.how === "waiting" ? "Show send" : "Show step"}
                </Button>
              )}
              {to && (
                <Button size="sm" kind="ghost" label={`Swap ${shown} for ${to} in ${numbersMasked(cp.title)} too`}
                  onClick={() => {
                    setSaid("");
                    void c.swapStainThere(runId, stepId, key, cp).then((ok) =>
                      setSaid(ok ? `Swapped for ${to} there too. Mini still asks you to allow that send.` : "It was not swapped there. Nothing changed."));
                  }}>
                  Swap there too
                </Button>
              )}
              {n?.offer && hasNoteCtl(c) && (
                <Button size="sm" kind="ghost" label={`Swap ${shown} for ${n.offer.to} in the note too`}
                  onClick={() => {
                    setSaid("");
                    void c.swapStainInNote(runId, stepId, key, cp).then((r) => setSaid(r.said));
                  }}>
                  Swap in the note too
                </Button>
              )}
              {canUndo && n?.rec && hasNoteCtl(c) && (
                <Button size="sm" kind="ghost" label={`Undo: put ${shown} back in the note`}
                  onClick={() => {
                    setSaid("");
                    void c.undoStainInNote(n.note, key).then((r) => setSaid(r.said));
                  }}>
                  Undo
                </Button>
              )}
              {f?.offer && hasFileCtl(c) && (
                <Button size="sm" kind="ghost" label={`Swap ${shown} for ${f.offer.to} in the file too`}
                  onClick={() => {
                    setSaid("");
                    void c.swapStainInFile(runId, stepId, key, cp).then((r) => setSaid(r.said));
                  }}>
                  Swap in the file too
                </Button>
              )}
              {canUndoFile && f?.rec && hasFileCtl(c) && (
                <Button size="sm" kind="ghost" label={`Undo: put ${shown} back in the file`}
                  onClick={() => {
                    setSaid("");
                    void c.undoStainInFile(f.path, key).then((r) => setSaid(r.said));
                  }}>
                  Undo
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {(more > 0 || canShow) && (
        <span class="stain-copy-more">
          {more > 0 && <span class="muted">{expanded ? `And ${more} more in this run, not listed.` : `And ${more} more in this run.`}</span>}
          {canShow && hasShowAllCtl(c) && (
            <Button key="show-all" size="sm" kind="ghost" expanded={expanded}
              label={expanded ? `Show fewer places with ${stainSpoken(item)}` : `Show them: ${toShow} more ${toShow === 1 ? "place" : "places"} with ${stainSpoken(item)}`}
              onClick={() => {
                if (!key) return;
                c.showAllStainCopies(runId, stepId, key, !expanded);
                redraw((n) => n + 1);
              }}>
              {expanded ? "Show fewer" : "Show them"}
            </Button>
          )}
        </span>
      )}
      {hasSweepCtl(c) && (sweep || (swept && sweptUntil && Date.now() < sweptUntil)) && (
        <span class="stain-acts">
          {sweep && (
            <Button size="sm" disabled={sweeping}
              label={more > 0
                ? `Swap ${shown} for ${sweep.to} in ${sweep.sends.length + sweep.notes.length + sweep.files.length} more places; ${unlisted}`
                : `Swap ${shown} for ${sweep.to} in ${sweep.sends.length + sweep.notes.length + sweep.files.length} more places`}
              onClick={() => {
                if (!key) return;
                setSaid("");
                setSweeping(true);
                void c.swapStainEverywhere(runId, stepId, key).then((r) => { setSweeping(false); setSaid(r.said); });
              }}>
              {more > 0 ? "Swap in the places listed" : "Swap in every place"}
            </Button>
          )}
          {swept && sweptUntil && Date.now() < sweptUntil && (
            <Button size="sm" kind="ghost" disabled={sweeping} label={`Undo everywhere: put ${shown} back in every place`}
              onClick={() => {
                if (!key) return;
                setSaid("");
                setSweeping(true);
                void c.undoStainEverywhere(runId, stepId, key).then((r) => { setSweeping(false); setSaid(r.said); });
              }}>
              Undo everywhere
            </Button>
          )}
        </span>
      )}
      {note && <span class="stain-copy-note">{note}</span>}
      {said && <span class="stain-copy-note" role="status">{said}</span>}
    </div>
  );
}

/** A drop on a row's marked address, as the card makes it: true once the host swapped it. */
interface RowDrop {
  held?: string;
  onDrop: (to: string) => Promise<boolean>;
}

/**
 * A value as the row speaks it (its buttons' names and the status line): a card or routing number by its kind and site,
 * never by its bullets or digits (`keptKind`, as in the memory sheet); a placeholder a tool left for a card number
 * (`[REDACTED-PAN]`) is a card number too. Anything else is the value itself.
 */
export function stainSpoken(i: Pick<StainItemView, "value" | "origin">): string {
  const kind = /^\[REDACTED[-_ ]PAN\]$/i.test(i.value.trim()) ? "card" : keptKind(i.value);
  if (kind === "card") return `a card number from ${i.origin}`;
  if (kind === "routing") return `a routing number from ${i.origin}`;
  // Round two hundred and eighteen: a card number inside other words is spoken masked.
  return numbersMasked(i.value);
}

/**
 * Round two hundred and eighteen: a value as the card shows it, in text and titles: a card or routing number by its kind
 * and last digits ("Card number ending 4242", `keptShown`), a card number inside other words as `•••• 4242`
 * (`numbersMasked`), anything else as written.
 */
export function stainShown(value: string): string {
  return keptKind(value) ? keptShown(value) : numbersMasked(value);
}

/** The places in a row the keyboard can be sent to, by class; the row's own line takes it when nothing else is there. */
type RowSpot = "undo" | "wash" | "vouch" | "swap" | "drop" | "unswap" | "line";
const SPOT: Record<RowSpot, string> = {
  undo: ".stain-undo",
  wash: ".stain-wash",
  vouch: ".stain-vouch-open",
  swap: ".stain-swap-open",
  drop: ".stain-drop",
  unswap: ".stain-unswap",
  line: ".stain-body > .stain-line",
};

/**
 * One value's row. A press keeps the keyboard's place (as Take back does in the memory sheet, and a swap on Mini's own
 * card): Wash goes to its Undo, Undo to Wash (or Vouch…, Swap for…, the marked address), the Vouch panel and the Swap menu
 * back to what opened them, a swap or a drop to Undo swap, Undo swap to Swap for…; the row's own line takes the focus when
 * none of those is there, so it never falls to the page, and nothing moves it out of the row. The focus is moved only while
 * it is in the row or nowhere, never from where a press or a click put it since. A polite status line on the card says
 * what changed, and Undo's 10 seconds wait while it has the focus.
 */
function ItemRow({ item, c, runId, stepId, request, drop, say }: { item: StainItemView; c: StainCtl; runId: string; stepId: string; request?: string; drop?: RowDrop; say: (s: string) => void }) {
  const [vouching, setVouching] = useState(false);
  const [swapping, setSwapping] = useState(false);
  // What opened the Swap menu: its button, or the marked address itself (a press or W); Cancel and Escape go back there.
  const [swapFrom, setSwapFrom] = useState<"button" | "drop">("button");
  const [unswapSaid, setUnswapSaid] = useState("");
  // Undo keeps its place while it has the focus: its 10 seconds wait until the focus leaves it.
  const [undoHeld, setUndoHeld] = useState(false);
  const li = useRef<HTMLLIElement>(null);
  const [focusTo, setFocusTo] = useState<{ n: number; to: RowSpot[] }>({ n: 0, to: [] });
  // The last request placed, and while one waits for the row to catch up, where the focus was parked meanwhile.
  const placed = useRef<{ n: number; for: number; parked?: HTMLElement; tries: number }>({ n: 0, for: 0, tries: 0 });
  const ask = (...to: RowSpot[]) => setFocusTo((x) => ({ n: x.n + 1, to: [...to, "line"] }));
  // A layout effect, each render while a request waits: the first place the row shows takes the focus. Until the row
  // shows the place asked for first (its state may arrive a render later), the focus waits where it is, or on the next
  // place along when it fell to the page; a few renders on, the request is done either way.
  useLayoutEffect(() => {
    const box = li.current;
    const p = placed.current;
    if (!box || !focusTo.n || p.n === focusTo.n) return;
    if (p.for !== focusTo.n) { p.for = focusTo.n; p.parked = undefined; p.tries = 0; }
    const finish = () => { p.n = focusTo.n; p.parked = undefined; p.tries = 0; };
    const a = document.activeElement;
    const lost = !a || a === document.body;
    // Never take the focus from outside the row, nor from where the person moved it since it was parked.
    if (!lost && (!box.contains(a) || (p.parked && a !== p.parked))) { finish(); return; }
    const at = focusTo.to.findIndex((t) => !!box.querySelector(SPOT[t]));
    const spot = at >= 0 ? focusTo.to[at] : undefined;
    const el = spot ? box.querySelector<HTMLElement>(SPOT[spot]) : null;
    if (at === 0 && el) { el.focus(); finish(); return; }
    if (el && (lost || p.parked)) { el.focus(); p.parked = el; }
    p.tries += 1;
    if (p.tries >= 3) finish();
  });
  const key = item.key;
  const spoken = stainSpoken(item);
  const shown = stainShown(item.value);
  const swaps = request ? c.stainSwapsOf(request) : [];
  const swappedTo = request && key ? swaps.find((s) => s.from === key)?.to : undefined;
  // Undo swap: only while the step waits (`request` is the waiting request); it puts back every swap on this send.
  const unswap = swappedTo && hasUnswapCtl(c)
    ? () => {
        setUnswapSaid("");
        const n = swaps.length;
        void c.unswapStain(runId, stepId).then((ok) => {
          if (!ok) { setUnswapSaid("The swap was not undone. Nothing changed."); ask("unswap"); return; }
          say(n > 1 ? `Put ${n} addresses back on this send. Mini still asks you to allow it.` : `Put ${shown} back on this send. Mini still asks you to allow it.`);
          ask("swap", "drop", "vouch");
        });
      }
    : undefined;
  const choices = item.state === "stained" && key && !swappedTo ? c.stainSwapChoices(runId, stepId, key) : [];
  const undoUntil = item.at ? item.at + WASH_UNDO_MS : undefined;
  useUntil(undoUntil);
  const clean = item.state === "washed" || item.state === "vouched";
  const canUndo = clean && !!key && !!undoUntil && (undoHeld || Date.now() < undoUntil);
  // Held, but Undo has gone (taken back elsewhere, or the press changed): the row's line takes the focus.
  useLayoutEffect(() => {
    if (!undoHeld || canUndo) return;
    setUndoHeld(false);
    ask();
  });
  const opener = (from: "button" | "drop"): RowSpot[] => (from === "drop" ? ["drop", "swap"] : ["swap", "drop"]);
  const choose = (from: "button" | "drop") => {
    if (!choices.length) return;
    setVouching(false);
    setSwapFrom(from);
    setSwapping(from === "drop" || !swapping);
  };
  const wash = () => {
    if (!key) return;
    const ok = c.washStain(runId, stepId, key);
    say(ok ? `Washed ${spoken} for this run. The card no longer marks it${request ? "; Mini still asks you to allow this send" : ""}.` : `${spoken} was not washed. Nothing changed.`);
    if (ok) ask("undo");
    else ask("wash");
  };
  const undo = () => {
    if (!key) return;
    setUndoHeld(false);
    if (c.unwashStain(runId, stepId, key)) { say(`Marked ${spoken} again.`); ask("wash", "vouch", "swap", "drop"); }
    else ask("undo");
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || (!swapping && !vouching)) return;
    e.preventDefault();
    e.stopPropagation();
    if (swapping) { setSwapping(false); ask(...opener(swapFrom)); }
    else { setVouching(false); ask("vouch"); }
  };
  const onDrop = drop && ((to: string) => {
    void drop.onDrop(to).then((ok) => { if (ok) ask("unswap"); });
  });
  const isUndo = (e: FocusEvent) => e.target instanceof Element && e.target.classList.contains("stain-undo");
  return (
    // Escape closes the row's open panel (Swap for… or Vouch…) and gives the focus back to what opened it.
    <li ref={li} class={`stain-item ${item.state}`} onKeyDown={onKey}
      onFocusIn={(e) => { if (isUndo(e)) setUndoHeld(true); }}
      onFocusOut={(e) => { if (isUndo(e) && document.hasFocus()) setUndoHeld(false); }}>
      <span class={`stain-mark${clean ? " clean" : ""}`} aria-hidden="true" />
      <span class="stain-body">
        {drop && onDrop && !swappedTo
          ? <DropValue item={item} drop={{ held: drop.held, onDrop }} onChoose={() => choose("drop")} />
          // Round two hundred and fifteen: a card or routing number by its kind and last digits, however the call separates them;
          // round two hundred and eighteen: a card number inside other words masked there (`stainShown`).
          : <code class="stain-val" title={shown}>{shown}</code>}
        <span class="stain-line" tabIndex={-1}>{swappedTo ? `Swapped for ${swappedTo} on this send. Mini still asks you to allow it.` : item.line}</span>
        {swappedTo && unswapSaid && <span class="stain-line" role="status">{unswapSaid}</span>}
      </span>
      {key && (
        <span class="stain-acts">
          {item.state === "washable" && <Button size="sm" class="stain-wash" label={`Wash ${spoken}`} onClick={wash}>Wash</Button>}
          {item.state === "stained" && !swappedTo && <Button size="sm" kind="ghost" class="stain-vouch-open" label={`Vouch for ${spoken}`} expanded={vouching} onClick={() => { setSwapping(false); setVouching(!vouching); }}>Vouch…</Button>}
          {choices.length > 0 && <Button size="sm" kind="ghost" class="stain-swap-open" expanded={swapping} onClick={() => choose("button")}>Swap for…</Button>}
          {unswap && (
            <Button size="sm" kind="ghost" class="stain-unswap" label={swaps.length > 1 ? `Undo all ${swaps.length} swaps on this send` : `Undo swap: put ${shown} back on this send`} onClick={unswap}>
              {swaps.length > 1 ? "Undo swaps" : "Undo swap"}
            </Button>
          )}
          {canUndo && <Button size="sm" kind="ghost" class="stain-undo" label={`Undo: mark ${spoken} again`} onClick={undo}>Undo</Button>}
        </span>
      )}
      {hasCopiesCtl(c) && <Copies c={c} item={item} runId={runId} stepId={stepId} request={request} swappedHere={!!swappedTo} canSwapHere={choices.length > 0 || !!drop} />}
      {swapping && key && choices.length > 0 && (
        <SwapMenu item={item} choices={choices} onCancel={() => { setSwapping(false); ask(...opener(swapFrom)); }}
          onPick={(to) => {
            const from = swapFrom;
            setSwapping(false);
            // The opener holds the focus while the host answers; then Undo swap, or the opener again with what went wrong.
            ask(...opener(from));
            void c.swapStain(runId, stepId, key, to).then((ok) => {
              if (ok) { say(`Swapped ${shown} for ${to} on this send. Mini still asks you to allow it.`); ask("unswap"); }
              else { say(`${shown} was not swapped. Nothing changed.`); ask(...opener(from)); }
            });
          }} />
      )}
      {vouching && item.state === "stained" && key && (
        <VouchPanel item={item} spoken={spoken} onCancel={() => { setVouching(false); ask("vouch"); }}
          onVouch={(said, picked) => {
            setVouching(false);
            if (c.vouchStain(runId, stepId, key, said, picked)) {
              say(`Vouched for ${spoken} on this send only. Other copies stay marked${request ? ", and Mini still asks you to allow it" : ""}.`);
              ask("undo");
            } else { say(`${spoken} was not vouched for. Nothing changed.`); ask("vouch"); }
          }} />
      )}
    </li>
  );
}

/** The stained values of a waiting step, for the request card. Nothing with the lab off, or on a step with no stain. */
export function StainValues({ step, c, runId: given }: { step: Step; c: Controller; runId?: string }) {
  // Wash by drop: the address picked up from the shelf, and the last thing a drop said (for the live region).
  const [held, setHeld] = useState<string | undefined>(undefined);
  const [said, setSaid] = useState("");
  // What a press on a row said (Wash, Undo, a vouch, a swap, Undo swap), for its own polite status line.
  const [rowSaid, setRowSaid] = useState("");
  const on = stainOn((c as Partial<Controller>).mini?.settings);
  // The card stays mounted while it shows nothing, so the lab turned off puts down what was held: on again, nothing is.
  useEffect(() => { if (!on) { setHeld(undefined); setSaid(""); setRowSaid(""); } }, [on]);
  if (!step.stain || !on || !hasStainCtl(c)) return null;
  // The run that recorded the step (a sub-agent's step shows on its lead run's card).
  const runs = (c as Partial<Controller>).state?.runs ?? {};
  const runId = Object.values(runs).find((r) => r?.steps?.some((x) => x.id === step.id))?.id ?? given;
  if (!runId) return null;
  const view = viewStain(step.stain, c.stainRecord(runId), c.stainKnown(runId), step.id);
  if (!view.items.length) return null;
  const waiting = step.status === "waiting" ? step.request : undefined;
  const shelf = waiting && hasDropCtl(c) ? c.stainShelf(runId, step.id) : [];
  // What is held must still be on the shelf (the step may have moved on, or the address stopped being clean).
  const holding = held && shelf.some((a) => a.address === held) ? held : undefined;
  const dropOn = (i: StainItemView): RowDrop | undefined => {
    const key = i.key;
    if (!shelf.length || !key || i.state !== "stained" || !hasDropCtl(c) || !c.stainCanDrop(runId, step.id, key)) return undefined;
    return {
      held: holding,
      onDrop: (to) => {
        setHeld(undefined);
        return c.dropStain(runId, step.id, key, to).then((ok) => {
          setSaid(ok ? `Swapped ${stainShown(i.value)} for ${to} on this send. Mini still asks you to allow it.` : `${stainShown(i.value)} was not swapped. Nothing changed.`);
          return ok;
        });
      },
    };
  };
  const hold = (a: string | undefined) => {
    setHeld(a);
    // Putting down clears only the holding line, never what a drop said (a drag ends after its drop).
    setSaid((was) => (a ? `Holding ${a}. Drop it on a marked address, or press Escape to put it down.` : was.startsWith("Holding ") ? "" : was));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !holding) return;
    e.preventDefault();
    e.stopPropagation();
    hold(undefined);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a part of the card, not a form; a fieldset brings a form's box and disabled semantics
    <div class="stain-values" role="group" aria-label="Text from other sites" onKeyDown={onKey}>
      <ul class="stain-list">{view.items.map((i) => <ItemRow key={`${i.field}\n${i.value}`} item={i} c={c} runId={runId} stepId={step.id} request={waiting} drop={dropOn(i)} say={setRowSaid} />)}</ul>
      {shelf.length > 0 && <Shelf shelf={shelf} held={holding} said={said} onHold={hold} />}
      <span class="sr-only" role="status">{said}</span>
      <span class="sr-only stain-row-said" role="status">{rowSaid}</span>
      <div class={`stain-note${view.clean ? " clean" : ""}`} role="status">{view.line}</div>
    </div>
  );
}
