// In which measures dishes are shown, for every screen that shows one: picked in the ⋯ menu of a dish, kept for the next time, and
// said under the ingredients whenever it changes what is read.
import { LinkButton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { DishOut } from "./answers";
import { isMeasures, type Measures } from "./measures";
import type { MoreItem } from "./parts";
import { here, keep, kept, OPEN } from "./unfinished";

const KEY = `${OPEN}measures`;
let picked: { at: string | undefined; to: Measures | null } | null = null;
const watching = new Set<() => void>();
const show = (to: Measures | null): void => { picked = { at: here(), to }; for (const look of [...watching]) look(); };

export function useMeasures(): [Measures | null, (to: Measures | null) => void] {
  const [, turn] = useState(0), at = here();
  useEffect(() => {
    const look = (): void => turn((n) => n + 1);
    watching.add(look);
    if (!picked || picked.at !== at) { picked = { at, to: null }; const asked = picked; void kept(KEY, at).then((v) => { const to = (v as { to?: unknown } | null)?.to; if (picked === asked && isMeasures(to)) show(to); }); }
    return () => { watching.delete(look); };
  }, [at]);
  const now = picked && picked.at === at ? picked.to : null;
  return [now, (to) => { show(to); void keep(KEY, to ? { to } : null, here()); }];
}

/** The row of the ⋯ menu, with its choices behind it. */
export function measuresItem(to: Measures | null, set: (to: Measures | null) => void): MoreItem {
  const row = (label: string, value: Measures | null, sub?: string): MoreItem => ({ label, sub, check: to === value, onSelect: () => set(value) });
  return { label: "Measures", icon: "sliders", sub: to === "metric" ? "Metric" : to === "us" ? "US" : "As written", onSelect: () => {}, rows: [row("As written", null), row("Metric", "metric", "g, ml, °C"), row("US", "us", "cups, oz, °F")] };
}

/** Says that the measures are not those the dish was written in. `was`: the dish as written; `now`: as it is shown. */
export function MeasuresLine({ was, now, to, onBack }: { was: DishOut; now: DishOut; to: Measures | null; onBack: () => void }) {
  if (!to || was === now) return null;
  const about = [...now.ingredients.map((i) => i.text), ...now.steps].some((t, n) => /\babout \d|\babout [½⅓⅔¼¾⅛]/.test(t) && t !== [...was.ingredients.map((i) => i.text), ...was.steps][n]);
  return <p class="muted small">{`Turned into ${to === "metric" ? "metric" : "US"} measures.${about ? " “About” means the weight of a cup, which differs a little." : ""}`} <LinkButton size="inline" onClick={onBack}>Show as written</LinkButton></p>;
}
