// The front of a card while it is written, with one press that hides a word in it: the words chosen, or the word at the cursor, go
// into a gap, and out of it again. What the gaps make is shown below, since a card is not what stands in the box then (gaps.ts).
import { Button, formatShortcut, shortcutTitle } from "@mini/kit";
import { type MutableRef, useEffect, useRef, useState } from "preact/hooks";
import { counted } from "./days";
import type { Pair } from "./decks";
import { hasGaps, toggleGap } from "./gaps";
import { SideField, Words } from "./parts";

const KEY = "Mod+G";
/** A word or two is a card by itself. From a sentence on, a part of it can be what is asked. */
const isSentence = (text: string): boolean => text.trim().split(/\s+/).length > 2;

type Field = Omit<Parameters<typeof SideField>[0], "label">;
export function FrontField({ onInput, value, ...field }: Field) {
  const box = useRef<HTMLDivElement>(null), [said, setSaid] = useState("");
  useEffect(() => setSaid(""), [value]);
  const now: MutableRef<string> = useRef(value);
  now.current = value;
  const hide = () => {
    const area = box.current?.querySelector("textarea");
    if (!area) return;
    const edit = toggleGap(area.value, area.selectionStart, area.selectionEnd);
    area.focus();
    if (typeof edit === "string") { setSaid(edit); return; }
    // As if it had been typed, so that the box's own Undo takes it back.
    area.setSelectionRange(edit.from, edit.to);
    let typed = false;
    try { typed = typeof document.execCommand === "function" && document.execCommand("insertText", false, edit.text); } catch { /* put in below */ }
    const next = `${now.current.slice(0, edit.from)}${edit.text}${now.current.slice(edit.to)}`;
    if (!typed || area.value !== next) { area.value = next; onInput(next); }
    area.setSelectionRange(edit.cursor, edit.cursor);
  };
  const offered = isSentence(value) || hasGaps(value);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears the shortcut in the field inside it
    <div class="front-field" ref={box} onKeyDown={(e) => {
      if (e.key.toLowerCase() !== "g" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!e.repeat) hide();
    }}>
      <SideField label="Front" {...field} value={value} onInput={onInput} />
      {offered && (
        // biome-ignore lint/a11y/noStaticElementInteractions: a press must not take the choice out of the box, and the button inside has the keys
        <span class="gap-press" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}><Button kind="ghost" size="sm" title={shortcutTitle("Hide the chosen word, to be asked for it", KEY)} shortcut={formatShortcut(KEY)} onClick={hide}>Hide a word</Button></span>
      )}
      <p class="said muted" role="status">{said}</p>
    </div>
  );
}

const SHOWN = 6;
/** The cards that a sentence with gaps makes. Nothing for any other card. */
export function GapCards({ cards }: { cards: readonly (Pair & { gap?: true })[] }) {
  if (!cards[0]?.gap) return null;
  return (
    <section class="gap-cards" aria-label="Cards from the gaps">
      <p class="muted">{`${cards.length === 1 ? "This makes one card" : `This makes ${counted(cards.length, "card")}, one for each gap`}. The answer is the whole sentence.`}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list">{cards.slice(0, SHOWN).map((c, i) => <li key={i}><Words lines>{c.front}</Words></li>)}</ul>
      {cards.length > SHOWN && <p class="muted">{`And ${cards.length - SHOWN} more.`}</p>}
    </section>
  );
}
