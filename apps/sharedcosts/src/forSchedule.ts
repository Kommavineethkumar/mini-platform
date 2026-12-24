// The days the costs that come every month come next, for Schedule to show beside the person's events (`dates.items`,
// developer/dates-items.md): each by what it is for and its group. Never an amount or who pays, which others in the room could read. Pure.
import { DATES_LIMITS, type DateItem, type DatesInput } from "@mini/sdk/dates";
import { keptLine } from "@mini/sdk/kept";
import { dayName, isDay } from "./days";
import { type Entry, type Group, isPayment } from "./group";
import { comingUp, nextOf } from "./monthly";

/** In a group that a team shares, only the costs that the person has a part in: the others are nothing to think of for them. */
export function costDates(groups: readonly { group: Pick<Group, "id" | "name" | "people" | "team">; entries: readonly Entry[] }[], { to }: DatesInput, today: string): DateItem[] {
  return groups.flatMap(({ group: { id, name, people, team }, entries }): DateItem[] => {
    const open = { view: "main", params: { group: id } }, coming = comingUp(entries), me = people.find((p) => p.me)?.id;
    return entries.flatMap((last): DateItem[] => {
      if (isPayment(last) || !coming.has(last.id) || (team && ![...last.paid, ...last.of].some(([p]) => p === me))) return [];
      const title = `${keptLine(last.what, DATES_LIMITS.title - name.length - 2) ?? ""}, ${name}`, out: DateItem[] = [];
      // The first one waits until it is added, so once its day is over it is something for today. Of the others only those still ahead count.
      for (let c = nextOf(last), first = true; c && isDay(c.date) && (first || c.date <= to); c = nextOf({ ...c, at: 0 }), first = false) {
        if (first || c.date >= today) out.push({ id: c.id, title, day: c.date < today ? today : c.date, detail: c.date < today ? `To add, was due ${dayName(c.date, today)}` : "Comes every month", open });
      }
      return out;
    });
  });
}
