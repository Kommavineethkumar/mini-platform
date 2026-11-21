// The true first run: instead of silently opening whichever app sorts first, offer Browser, Editor or Agent. Three real
// buttons, the first focused, each launching through the normal open path (`openView`).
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
  // On screen it stands in for the empty pane (Panes.tsx reads the same signal and draws none).
  if (!firstRunShown.value) return null;
  const pick = (appId: string) => { finishFirstRunChoice(); openView({ appId }); focusFrontView(); };
  return (
    <section class="first-run" aria-labelledby="first-run-title">
      <h2 id="first-run-title">What would you like to start with?</h2>
      <p class="first-run-hint">You can open anything else from the sidebar or with ⌘K.</p>
      <div class="first-run-choices">
        {choices.map((c, i) => (
          <button key={c.appId} type="button" class="first-run-btn" ref={i === 0 ? first : undefined} aria-label={`Start with ${c.name}`} onClick={() => pick(c.appId)}>{c.name}</button>
        ))}
      </div>
    </section>
  );
}
