// The days the costs that come every month come next, and the day a group settles up by, for Schedule to show beside the person's events (`dates.items`,
// developer/dates-items.md) and for an agent asked what is coming up: each by what it is for and its group. Never an amount or who pays, which others in the room could read. Pure.
import { DATES_LIMITS, type DateItem, type DatesInput } from "@mini/sdk/dates";
import { keptLine } from "@mini/sdk/kept";
import { dayName, isDay } from "./days";
import { type Entry, type Group, isPayment, settleDay } from "./group";
import { comingUp, nextOf } from "./monthly";

type Shown = readonly { group: Pick<Group, "id" | "name" | "people" | "team" | "settleBy" | "sums">; entries: readonly Entry[] }[];
/** A cost of every month that comes next, or the day a group settles up by. Its `date` is over while it still waits. */
export interface Ahead { kind: "monthly" | "settle"; id: string; name: string; group: string; groupName: string; date: string }

/** In a group that a team shares, only the costs that the person has a part in: the others are nothing to think of for them. */
export function costsAhead(groups: Shown, to: string, today: string): Ahead[] {
  return groups.flatMap(({ group, entries }): Ahead[] => {
    const { id, name, people, team, sums } = group, by = settleDay(group), of = { group: id, groupName: name };
    const coming = comingUp(entries), me = people.find((p) => p.me)?.id;
    // For who still has to pay. A group of one's own is kept for the others too, so there it stands until nobody has to.
    const settling: Ahead[] = by && (!team || sums.mine < 0) ? [{ kind: "settle", id: `${id}/settle`, name: "Settle up", ...of, date: by }] : [];
    return [...settling, ...entries.flatMap((last): Ahead[] => {
      if (isPayment(last) || !coming.has(last.id)) return [];
      const next = nextOf(last, people);
      if (team && ![...next?.paid ?? [], ...next?.of ?? []].some(([p]) => p === me)) return [];
      const out: Ahead[] = [];
      // The first one waits until it is added, so it stands also once its day is over. Of the others only those still ahead count.
      for (let c = next, first = true; c && isDay(c.date) && (first || c.date <= to); c = nextOf({ ...c, at: 0 }, people), first = false) {
        if (first || c.date >= today) out.push({ kind: "monthly", id: c.id, name: last.what, ...of, date: c.date });
      }
      return out;
    })];
  });
}

/** What is over is something for today in Schedule. */
export function costDates(groups: Shown, { to }: DatesInput, today: string): DateItem[] {
  return costsAhead(groups, to, today).map(({ kind, id, name, group, groupName, date }): DateItem => {
    const over = date < today, was = over ? `was due ${dayName(date, today)}` : "", open = { view: "main", params: { group } };
    return kind === "settle" ? { id, title: `Settle up, ${groupName}`, day: over ? today : date, detail: over ? `W${was.slice(1)}` : "There is still something to pay", open }
      : { id, title: `${keptLine(name, DATES_LIMITS.title - groupName.length - 2) ?? ""}, ${groupName}`, day: over ? today : date, detail: over ? `To add, ${was}` : "Comes every month", open };
  });
}
