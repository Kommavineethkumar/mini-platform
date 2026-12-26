// The places of the app, under the entry line: the month's entries, and how its budgets stand. Both show the month that is chosen.
import { Segmented } from "@mini/kit";

export type Place = "month" | "budgets";
const ITEMS: { value: Place; label: string }[] = [{ value: "month", label: "Month" }, { value: "budgets", label: "Budgets" }];

/** A place by its name in `params`, when the app is opened there. */
export const placeIn = (v: unknown): Place | null => ITEMS.find((i) => i.value === v)?.value ?? null;

export function Places({ place, setPlace }: { place: Place; setPlace: (p: Place) => void }) {
  return <div class="places"><Segmented label="Show" items={ITEMS} value={place} onChange={setPlace} /></div>;
}
