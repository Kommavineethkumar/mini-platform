// The true first run: instead of silently opening whichever app sorts first, offer Browser, Editor or Agent as numbered
// rows. Real buttons, the first focused; a row launches by click, Enter or its number, through the normal open path
// (`openView`). The rows come from `firstRunOffer`, so whatever is installed is what is listed.
import { Kbd, formatShortcut } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import { finishFirstRunChoice, firstRunOffer, firstRunShown, layout, openView } from "../state/store";
import { focusFrontView } from "./focusReturn";

export function FirstRunChoice() {
  const choices = firstRunOffer.value;
  const first = useRef<HTMLButtonElement>(null);
  const empty = layout.value.items.length === 0;
  useEffect(() => { if (empty) first.current?.focus(); }, [empty]);
  // Something else opened (palette, launcher): the choice has been made for them.
  useEffect(() => { if (!empty) finishFirstRunChoice(); }, [empty]);
  const pick = (appId: string) => { finishFirstRunChoice(); openView({ appId }); focusFrontView(); };
  // A bare number picks that row. Typing in a field, or a chord with a modifier, is never a pick.
  useEffect(() => {
    if (!firstRunShown.value) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented || !/^[1-9]$/.test(e.key)) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // A dialog, menu or result list owns its keys: a digit there belongs to it, not to the first-run rows.
      if (t instanceof Element && t.closest('[role="dialog"],[role="listbox"],[role="menu"]')) return;
      const c = firstRunOffer.value[Number(e.key) - 1];
      if (!c) return;
      e.preventDefault();
      pick(c.appId);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [firstRunShown.value]);
  // On screen it stands in for the empty pane (Panes.tsx reads the same signal and draws none).
  if (!firstRunShown.value) return null;
  const range = choices.length > 1 ? `1 to ${choices.length}` : "1";
  return (
    <section class="first-run" aria-labelledby="first-run-title">
      <h2 id="first-run-title">What would you like to start with?</h2>
      <ol class="first-run-choices">
        {choices.map((c, i) => (
          <li key={c.appId}>
            <button type="button" class="first-run-btn" ref={i === 0 ? first : undefined} aria-label={`Start with ${c.name}`} aria-keyshortcuts={String(i + 1)} onClick={() => pick(c.appId)}>
              <Kbd>{i + 1}</Kbd><span class="first-run-name">{c.name}</span>
            </button>
          </li>
        ))}
      </ol>
      <p class="first-run-hint">Press {range} to choose, or <Kbd>{formatShortcut("Mod+K")}</Kbd> to search everything.</p>
    </section>
  );
}
