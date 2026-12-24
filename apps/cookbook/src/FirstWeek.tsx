// What an empty cookbook offers: tick a few plain dishes, and their days and one shopping list are made in the same press. A dish of
// the person's own, a pasted recipe or a file of them starts from here too.
import { BusyButton, Button, Checkbox, EmptyPanel, NumberField, textPx } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { LIMITS } from "./dish";
import { aboutPick, type FirstDish, PICKS, TICKED } from "./firstDinners";
import { counted } from "./sentences";

/** `asked` goes up each time Mini asks for the first step. */
export function FirstWeek({ asked, onPlan, onAdd, onPaste, onImport }: { asked: number; onPlan: (picks: FirstDish[], people: number) => Promise<void>; onAdd: () => void; onPaste: () => void; onImport: () => void }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(TICKED), [people, setPeople] = useState<number | null>(2), [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), picks = PICKS.filter((p) => ticked.has(p.name));
  useEffect(() => { if (asked) box.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true }); }, [asked]);
  const tick = (name: string, on: boolean): void => setTicked((was) => { const next = new Set(was); if (on) next.add(name); else next.delete(name); return next; });
  async function plan(): Promise<void> {
    if (busy || !picks.length || !people) return;
    setBusy(true);
    // The page is another one once there are dishes; it stays only when something went wrong.
    try { await onPlan(picks, people); } finally { setBusy(false); }
  }
  return (
    <EmptyPanel fill class="first" level={1} icon="book" title="What is for dinner this week?" body="Tick a few dishes. You get a plan for the week and one shopping list.">
      <div ref={box} class="first-week">
        <fieldset class="picks" aria-label="Dishes to pick from">
          {PICKS.map((p) => <Checkbox key={p.name} checked={ticked.has(p.name)} onChange={(on) => tick(p.name, on)} label={p.name} sub={aboutPick(p)} />)}
        </fieldset>
        <div class="first-plan">
          <NumberField label="For how many" value={people} onInput={setPeople} min={1} max={LIMITS.serves} steppers width={textPx(110)} />
          <BusyButton kind="primary" busy={busy} busyLabel="Planning…" disabled={!picks.length || !people} onClick={() => void plan()}>{picks.length ? `Plan ${counted(picks.length, "dinner")}` : "Plan dinners"}</BusyButton>
        </div>
        <p class="muted">Or begin with your own.</p>
        <div class="starters">
          <Button icon="plus" onClick={onAdd}>Add dish</Button>
          <Button icon="copy" onClick={onPaste}>Paste a whole recipe</Button>
          <Button icon="upload" onClick={onImport}>Import recipes</Button>
        </div>
      </div>
    </EmptyPanel>
  );
}
