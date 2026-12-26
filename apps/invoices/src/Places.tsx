// The places of Invoices, as tabs above the list. A tab is there once its place has something in it, and while the person is in it.
import { Tabs } from "@mini/kit";

export type Place = "invoices" | "repeating";
const PLACES: { value: Place; label: string }[] = [
  { value: "invoices", label: "Invoices" },
  { value: "repeating", label: "Repeating" },
];
export const isPlace = (v: unknown): v is Place => PLACES.some((p) => p.value === v);

export function Places({ place, setPlace, repeating }: { place: Place; setPlace: (place: Place) => void; /** Something repeats. */ repeating: boolean }) {
  const items = PLACES.filter((p) => p.value !== "repeating" || repeating || place === "repeating");
  return items.length > 1 ? <Tabs label="What to look at" items={items} value={place} onChange={setPlace} /> : null;
}
