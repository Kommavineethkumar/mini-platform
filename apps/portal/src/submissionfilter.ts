// The status chips over each list on Requests: All, then every status that has something, each with its count. A status
// nobody has is not offered, and a list with one status needs no chips at all. Pure, unit-tested in submissionfilter.test.tsx.

/** What an app submission's status is called, in the order the chips show them. */
export const SUBMISSION_STATUS: Record<string, string> = { pending: "Pending", rejected: "Sent back", approved: "Approved", withdrawn: "Withdrawn", blocked: "Blocked" };
/** The same for what an agent asked an admin. */
export const AGENT_STATUS: Record<string, string> = { pending: "Waiting", allowed: "Allowed", denied: "Not allowed", expired: "Expired" };

export interface StatusChoice { value: string; label: string; n: number }

/** The statuses found, in the order of `labels`, with how many there are of each; one without words here comes last under its own name. */
export function statusChoices(statuses: readonly string[], labels: Record<string, string>): StatusChoice[] {
  const n = new Map<string, number>();
  for (const s of statuses) n.set(s, (n.get(s) ?? 0) + 1);
  return [...new Set([...Object.keys(labels), ...n.keys()])].flatMap((value) => {
    const count = n.get(value);
    return count ? [{ value, label: labels[value] ?? value.charAt(0).toUpperCase() + value.slice(1), n: count }] : [];
  });
}

/** The chip in force: the one picked while anything still has that status, otherwise All (""). A request that is decided while
 *  its chip is on leaves for the chip it now belongs to, and an empty chip is never left behind. */
export const statusPicked = (picked: string, choices: readonly StatusChoice[]): string => (choices.length > 1 && choices.some((c) => c.value === picked) ? picked : "");
