// What Invoices holds, side by side at the top of its list. Shown once there is something in it. “Repeating” is there once
// something repeats, and while the person is in it.
import { Tabs } from "@mini/kit";

export type Place = "invoices" | "quotes" | "repeating";
const PLACES: { value: Place; label: string }[] = [
  { value: "invoices", label: "Invoices" },
  { value: "quotes", label: "Quotes" },
  { value: "repeating", label: "Repeating" },
];
export const isPlace = (v: unknown): v is Place => PLACES.some((p) => p.value === v);

export function Places({ place, setPlace, repeating }: { place: Place; setPlace: (place: Place) => void; /** Something repeats. */ repeating: boolean }) {
  const items = PLACES.filter((p) => p.value !== "repeating" || repeating || place === "repeating");
  return <Tabs label="What to look at" items={items} value={place} onChange={setPlace} />;
}
