// The places in the app, under the entry line: the month, and what many months say together.
import { Tabs } from "@mini/kit";

export type Place = "month" | "insights";
const PLACES: { value: Place; label: string }[] = [{ value: "month", label: "Month" }, { value: "insights", label: "Insights" }];
export const isPlace = (v: unknown): v is Place => PLACES.some((p) => p.value === v);

export const Places = ({ place, setPlace }: { place: Place; setPlace: (p: Place) => void }) => <div class="places"><Tabs label="Places in Spending" items={PLACES} value={place} onChange={setPlace} /></div>;
