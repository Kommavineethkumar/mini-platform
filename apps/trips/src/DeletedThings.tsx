// "Recently deleted" of a shared trip: what anybody in the team took off the plan, the bookings and the lists, and the way back for everyone.
import { DeletedShared } from "@mini/past";
import { useEffect, useReducer } from "preact/hooks";
import type { Booking, Bring, DateIdea, PlanItem, Todo } from "./core";
import { dayTitle, rangeText } from "./days";
import { TYPE_NAMES } from "./plan";
import type { Sharing } from "./shared";
import { readRow } from "./team";
import type { Kept } from "./teamRooms";

/** How something that was deleted is known: what it is, where it was and on which day. */
export function goneWords(of: string, value: Kept, today: string): { title: string; line?: string } {
  const x = readRow(of, value), on = (day?: string, time?: string): string | undefined => (day ? [dayTitle(day), time].filter(Boolean).join(", ") : undefined);
  if (!x) return { title: "Something from the trip" };
  switch (of.slice(0, 2)) {
    case "p.": { const p = x as PlanItem; return { title: p.text, line: on(p.day, p.time) ?? "An idea" }; }
    case "b.": { const b = x as Booking; return { title: b.title, line: [b.open ? "Still to book" : TYPE_NAMES[b.type], on(b.from, b.fromTime)].filter(Boolean).join(", ") }; }
    case "d.": { const d = x as DateIdea; return { title: rangeText(d.from, d.to, today), line: "Suggested dates" }; }
    case "j.": { const t = x as Todo; return { title: t.text, line: t.day ? `To do by ${dayTitle(t.day)}` : "To do" }; }
    default: { const b = x as Bring; return { title: b.amount > 1 ? `${b.amount} ${b.name}` : b.name, line: "To bring for everyone" }; }
  }
}

export function DeletedThings({ sharing, today, onClose }: { sharing: Sharing; today: string; onClose: () => void }) {
  const [, draw] = useReducer((n: number) => n + 1, 0), { past, there, back } = sharing.gone;
  useEffect(() => past?.subscribe(() => draw(0)), [past]);
  // Its trip is not shared any more: App says so.
  if (!past) return null;
  return <DeletedShared past={past} what="from this trip" place={sharing.place} there={there} describe={(value, of) => goneWords(of, value, today)} onBack={back} onClose={onClose} />;
}
