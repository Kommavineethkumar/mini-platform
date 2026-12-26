// The places of the app, under the entry line: the month's entries, how its budgets stand, and what many months say together. The first
// two show the month that is chosen.
import { Tabs } from "@mini/kit";

export type Place = "month" | "budgets" | "insights";
const ITEMS: { value: Place; label: string }[] = [{ value: "month", label: "Month" }, { value: "budgets", label: "Budgets" }, { value: "insights", label: "Insights" }];

/** A place by its name in `params`, when the app is opened there. */
export const placeIn = (v: unknown): Place | null => ITEMS.find((i) => i.value === v)?.value ?? null;

export const Places = ({ place, setPlace }: { place: Place; setPlace: (p: Place) => void }) => <div class="places"><Tabs label="Places in Spending" items={ITEMS} value={place} onChange={setPlace} /></div>;
