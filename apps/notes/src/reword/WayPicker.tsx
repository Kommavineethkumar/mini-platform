// How to reword the chosen words: a ready choice, or a wish in one's own words. It says what will be sent, before anything is.
import { useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { WISH_MAX, cleanWish, type Choice } from "./ask";

export function WayPicker({ choices, onPick, onWish }: { choices: readonly Choice[]; onPick: (c: Choice) => void; onWish: (wish: string) => void }) {
  const [typed, setTyped] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const wish = cleanWish(typed);
  /** Up and down go through the choices and on to the field. */
  const step = (e: KeyboardEvent) => {
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!by || e.isComposing) return;
    e.preventDefault();
    const stops: HTMLElement[] = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? []), ...(field.current ? [field.current] : [])];
    stops[(stops.indexOf(document.activeElement as HTMLElement) + by + stops.length) % stops.length]?.focus();
  };
  return (
    <div class="reword-pick">
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws a frame of its own */}
      <div ref={list} role="group" aria-label="Ways to reword" onKeyDown={step}>
        {choices.map((c) => (
          <button key={c.id} type="button" class="mi" onClick={() => onPick(c)}><span class="mi-ic" aria-hidden="true"><Icon name={c.icon} size={14} /></span><span class="t">{c.label}</span></button>
        ))}
      </div>
      <form class="reword-own" onSubmit={(e) => { e.preventDefault(); if (wish) onWish(wish); }}>
        <label for="reword-wish">Or say how</label>
        <div class="reword-wish">
          <input ref={field} id="reword-wish" class="inp" type="text" value={typed} maxLength={WISH_MAX} autocomplete="off" placeholder="For my landlord, polite but firm" onInput={(e) => setTyped(e.currentTarget.value)} onKeyDown={step} />
          <Button size="sm" type="submit" disabled={!wish}>Reword</Button>
        </div>
      </form>
      <p class="reword-sent">Your model gets only the words you chose, and how to change them. Nothing is sent until you pick.</p>
    </div>
  );
}
