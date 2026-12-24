// What a change to a shared trip is called in the team's "What changed" list, after the person's name. Everyone in the workspace reads it,
// so it says what was done and never what is in it. It is made from what went to the team, so nothing a person keeps to themselves is told.
import type { Change } from "./team";

const some = (n: number, one: string, more: string): string => (n === 1 ? one : more.replace("#", String(n)));
const packed = (v: unknown): boolean => { const brought = (v as { brought?: unknown } | null)?.brought; return Array.isArray(brought) && brought[1] === true; };
const booked = (v: unknown): unknown[] => { const how = (v as { booked?: unknown } | null)?.booked; return Array.isArray(how) ? how : []; };
const doing = (v: unknown): unknown[] => { const how = (v as { doing?: unknown } | null)?.doing; return Array.isArray(how) ? how : []; };
const parsed = (was: string | null): Record<string, unknown> | null => (was === null ? null : (JSON.parse(was) as Record<string, unknown>));

/** What bringing back something that was deleted is called, by the kind of its entry. */
export const backWords = (row: string): string => ({ "p.": "brought something back to the plan", "b.": "brought back a booking", "d.": "brought back suggested dates", "j.": "brought back something to do" }[row.slice(0, 2)] ?? "brought back something to bring");

export function didWords(changes: readonly Change[], undo?: boolean): string | null {
  const first = changes[0];
  if (!first) return null;
  if (undo) return "took a change back";
  // New dates can move the whole plan along: that is one thing the person did.
  const head = changes.find((c) => c.id === "t"), dated = (v: Record<string, unknown> | null): boolean => Array.isArray(v?.dates) && v.dates.length > 0;
  if (head) return dated(head.value) && !dated(parsed(head.was)) ? "set the dates" : "changed the trip’s details";
  const kind = first.id.slice(0, 2), n = changes.length;
  // Who drops out leaves all that they do to the others at once.
  if (changes.some((c) => c.id.slice(0, 2) !== kind) && changes.every((c) => c.claims)) return "changed who does what";
  if (kind === "p.") return first.was === null ? some(n, "added to the plan", "added # things to the plan") : first.value ? "changed the plan" : some(n, "took something off the plan", "took # things off the plan");
  if (kind === "b.") {
    const was = booked(parsed(first.was)), now = booked(first.value), open = (first.value ? now : was)[0] === "open";
    if (first.was === null) return open ? some(n, "added something to book", "added # things to book") : some(n, "added a booking", "added # bookings");
    if (!first.value) return open ? some(n, "deleted something to book", "deleted # things to book") : some(n, "deleted a booking", "deleted # bookings");
    if (was[0] === "open" && !open) return "booked something";
    if (was[0] !== "open" || !open) return "changed a booking";
    return JSON.stringify(was) === JSON.stringify(now) ? "changed something to book" : "changed who books what";
  }
  if (kind === "j.") {
    if (first.was === null) return some(n, "added something to do", "added # things to do");
    if (!first.value) return some(n, "deleted something to do", "deleted # things to do");
    const [, was, did] = doing(parsed(first.was)), [, now, does] = doing(first.value);
    if (does === true && did !== true) return "finished something to do";
    if (!first.claims) return "changed something to do";
    // Not done after all is left for the trip itself to show.
    return now && JSON.stringify(was) === JSON.stringify(now) ? null : "changed who does what";
  }
  if (kind === "d.") return first.value ? "suggested dates" : "deleted suggested dates";
  if (first.was === null) return some(n, "added something to bring", "added # things to bring");
  if (!first.value) return some(n, "took something off the list to bring", "took # things off the list to bring");
  if (packed(first.value) && !packed(parsed(first.was))) return "packed something for everyone";
  return first.claims ? "changed who brings what" : "changed what to bring";
}
