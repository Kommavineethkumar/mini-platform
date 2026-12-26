// Who has seen a check-in, in words (`GET /project-updates/{id}/seen`). The portal gives names only to the check-in's author and to
// people who manage the project; everybody else hears how many.
import { mini, toPortalError } from "./host";

export interface SeenBy { count: number; names: string[] | null }

/** Always asked anew: a view is not part of the organisation's change feed. */
export async function readSeenBy(account: string, update: string): Promise<SeenBy> {
  try {
    const r = await mini.portal.request<{ count?: unknown; seen?: { name?: unknown }[] | null }>(account, "GET", `/project-updates/${encodeURIComponent(update)}/seen`, undefined);
    const names = Array.isArray(r?.seen) ? r.seen.map((x) => (typeof x?.name === "string" && x.name.trim()) || "Someone") : null;
    return { count: Math.max(Number(r?.count) || 0, names?.length ?? 0), names };
  } catch (e) { throw toPortalError(e); }
}

/** "Not seen yet", "Seen by Ben", "Seen by Ben and Cara", "Seen by Ben and 2 others"; without names "Seen by 3 people". */
export function seenWords({ count, names }: SeenBy): string {
  if (!count) return "Not seen yet";
  if (!names?.length) return `Seen by ${count} ${count === 1 ? "person" : "people"}`;
  if (names.length === 1) return `Seen by ${names[0]}`;
  return names.length === 2 ? `Seen by ${names[0]} and ${names[1]}` : `Seen by ${names[0]} and ${names.length - 1} others`;
}
