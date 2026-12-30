// A pill-shaped search for a list on one of the Browser's own pages (Extensions, gathered highlights): the "/" key focuses it
// from anywhere on the page unless the person is already typing somewhere, Escape clears it, and a quiet count says how many
// rows the list shows. Nothing here is kept; the caller owns the text.
import { useEffect, useRef } from "preact/hooks";
import { Icon } from "@mini/kit";
import "./ListFilterField.css";

/** True when a key press lands where the person types (a field, a text area, an editor), so "/" is theirs, not ours. */
export function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

export function ListFilterField({ value, onInput, label, placeholder, count }: { value: string; onInput(v: string): void; label: string; placeholder: string; count?: string }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      const input = box.current;
      if (!input?.isConnected) return;
      // A modal owns the keys even if it was rendered inline rather than in a portal.
      const modal = (e.target instanceof Element ? e.target.closest('[aria-modal="true"]') : null) ?? document.querySelector('[aria-modal="true"]');
      if (modal && !modal.contains(input)) return;
      // A portal such as Downloads owns keys from inside it, even when the list remains visible behind it.
      const portal = e.target instanceof Element ? e.target.closest(".mini-portal") : null;
      if (portal && portal !== input.closest(".mini-portal")) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div class="lff">
      <span class="lff-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
      {/* biome-ignore lint/a11y/useSemanticElements: Native search clears the whole value on a composing Escape. Retain the searchbox role without the native clear. */}
      <input ref={box} class="lff-input" type="text" role="searchbox" inputMode="search" enterKeyHint="search" aria-label={label} placeholder={placeholder} value={value} spellcheck={false}
        aria-keyshortcuts="/"
        onInput={(e) => onInput((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          // Escape belongs to the input method while a candidate is being composed.
          if (e.key !== "Escape" || !value || e.isComposing || e.keyCode === 229) return;
          e.preventDefault(); e.stopPropagation(); onInput("");
        }} />
      {/* Always here: a live region that arrives together with its words is often not read out. */}
      <span class={count ? "lff-count" : "sr-only"} aria-live="polite">{count}</span>
      {!value && <span class="lff-key" aria-hidden="true">/</span>}
    </div>
  );
}
