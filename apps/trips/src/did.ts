// What a change to a shared trip is called in the team's "What changed" list, after the person's name. Everyone in the workspace reads it,
// so it says what was done and never what is in it. It is made from what went to the team, so nothing a person keeps to themselves is told.
import type { Change } from "./team";

const some = (n: number, one: string, more: string): string => (n === 1 ? one : more.replace("#", String(n)));
const packed = (v: unknown): boolean => { const brought = (v as { brought?: unknown } | null)?.brought; return Array.isArray(brought) && brought[1] === true; };
const parsed = (was: string | null): Record<string, unknown> | null => (was === null ? null : (JSON.parse(was) as Record<string, unknown>));

export function didWords(changes: readonly Change[], undo?: boolean): string | null {
  const first = changes[0];
  if (!first) return null;
  if (undo) return "took a change back";
  // New dates can move the whole plan along: that is one thing the person did.
  const head = changes.find((c) => c.id === "t"), dated = (v: Record<string, unknown> | null): boolean => Array.isArray(v?.dates) && v.dates.length > 0;
  if (head) return dated(head.value) && !dated(parsed(head.was)) ? "set the dates" : "changed the trip’s details";
  const kind = first.id.slice(0, 2), n = changes.length;
  if (kind === "p.") return first.was === null ? some(n, "added to the plan", "added # things to the plan") : first.value ? "changed the plan" : some(n, "took something off the plan", "took # things off the plan");
  if (kind === "b.") return first.was === null ? some(n, "added a booking", "added # bookings") : first.value ? "changed a booking" : some(n, "deleted a booking", "deleted # bookings");
  if (kind === "d.") return first.value ? "suggested dates" : "deleted suggested dates";
  if (first.was === null) return some(n, "added something to bring", "added # things to bring");
  if (!first.value) return some(n, "took something off the list to bring", "took # things off the list to bring");
  if (packed(first.value) && !packed(parsed(first.was))) return "packed something for everyone";
  return first.claims ? "changed who brings what" : "changed what to bring";
}
