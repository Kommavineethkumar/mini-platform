// Find a card in a big session: a search over the board's cards (their words and who wrote them) and a chip for each label
// in use, with its count. The lanes then show only the cards that match, on this person's screen alone. It shows once the
// board has more than FIND_FROM cards, and stays while something is being looked for.
import { useEffect, useRef } from "preact/hooks";
import { Field, Icon, IconButton } from "@mini/kit";
import { finding, LABEL_ICON, LABEL_TEXT, LABELS, LIMITS, NO_FIND, type CardFind, type Label } from "./model";
import { KEYS } from "./shortcuts";

export const FIND_LABEL = "Find a card";

/** Whether a key press lands in something the person types into. */
function typingIn(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

export function FindCards({ find, onFind, counts, found, total, onGo }: {
  find: CardFind;
  onFind: (f: CardFind) => void;
  /** How many cards carry each label. */
  counts: Readonly<Record<Label, number>>;
  /** How many cards match, and how many the board has. */
  found: number;
  total: number;
  /** Enter in the search: the keyboard goes to the first card found. */
  onGo: () => void;
}) {
  const box = useRef<HTMLElement>(null);
  const input = () => box.current?.querySelector<HTMLInputElement>("input") ?? null;
  const on = finding(find);
  const clear = () => { onFind(NO_FIND); input()?.focus(); };
  useEffect(() => {
    input()?.setAttribute("aria-keyshortcuts", KEYS.search.toUpperCase());
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.search || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      const at = input();
      if (!at) return;
      e.preventDefault();
      at.focus();
      at.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // A label's chip shows while a card carries it, or while it is the one chosen.
  const chips = LABELS.filter((l) => counts[l] > 0 || find.label === l);
  return (
    <search ref={box} class="card-find"
      onKeyDown={(e) => {
        // Escape clears the words first, then the label.
        if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || (find.words === "" && find.label === null)) return;
        e.preventDefault(); e.stopPropagation();
        onFind(find.words !== "" ? { ...find, words: "" } : NO_FIND);
      }}>
      <div class="card-find-field">
        <Field ariaLabel={FIND_LABEL} placeholder={FIND_LABEL} icon="search" value={find.words} onEnter={onGo}
          onInput={(v) => onFind({ ...find, words: v.slice(0, LIMITS.title) })}
          trailing={find.words !== "" ? <IconButton icon="x" label="Clear search" size={14} onClick={() => { onFind({ ...find, words: "" }); input()?.focus(); }} />
            : <span class="kbd key-hint search-key" aria-hidden="true" title="Press S to find a card">S</span>} />
      </div>
      {chips.length > 0 && (
        // biome-ignore lint/a11y/useSemanticElements: a named group of buttons, not a form's fieldset
        <div class="card-find-labels" role="group" aria-label="Show cards with one label">
          <button type="button" class="filter-chip" aria-pressed={find.label === null} onClick={() => onFind({ ...find, label: null })}>All<span class="n">{total}</span></button>
          {chips.map((l) => (
            <button key={l} type="button" class="filter-chip" data-label={l} aria-pressed={find.label === l} onClick={() => onFind({ ...find, label: find.label === l ? null : l })}>
              <Icon name={LABEL_ICON[l]} size={12} />{LABEL_TEXT[l]}<span class="n">{counts[l]}</span>
            </button>
          ))}
        </div>
      )}
      <p class={on ? "card-find-count muted" : "sr-only"} aria-live="polite">{!on ? "" : found === 0 ? "No cards match" : `${found} of ${total} cards match`}</p>
      {on && found === 0 && <button type="button" class="card-text-toggle" onClick={clear}>Show all cards</button>}
    </search>
  );
}
