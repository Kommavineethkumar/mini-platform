// What Invoices holds, side by side at the top of its list: invoices and quotes. Shown once there is something in one of them.
import { Tabs } from "@mini/kit";

export type Place = "invoices" | "quotes";
const PLACES: { value: Place; label: string }[] = [
  { value: "invoices", label: "Invoices" },
  { value: "quotes", label: "Quotes" },
];
export const isPlace = (v: unknown): v is Place => PLACES.some((p) => p.value === v);

export function Places({ place, setPlace }: { place: Place; setPlace: (place: Place) => void }) {
  return <Tabs label="What to look at" items={PLACES} value={place} onChange={setPlace} />;
}
