// "Used in": of everything kept about a page or a PDF, what was made from it. Notes that quote or cite it, boards with a card from
// it and chats whose answer rests on it come first and are counted together; what is only kept beside it (bookmarks, memory,
// other notes from the site) follows. Pure: the panel draws what these give.
import type { KeptGroup, KeptMiss } from "./about";
import type { AboutSection } from "../about/match";

/** Notes' own sections that were made from the place; "From this site" is about its neighbours. */
export const isUse = (s: Pick<AboutSection, "id">): boolean => s.id !== "site";

/** Each app's sections made from the place, and the rest, as two lists of groups. An app with both is in both. */
export function splitGroups(groups: readonly KeptGroup[]): { uses: KeptGroup[]; beside: KeptGroup[] } {
  const only = (uses: boolean) => groups.flatMap((g) => {
    const sections = g.sections.filter((s) => (s.uses === true) === uses);
    return sections.length ? [{ ...g, sections }] : [];
  });
  return { uses: only(true), beside: only(false) };
}

/**
 * How many places used it, when more than notes did; null while only notes have (the panel then keeps its plain name). Notes'
 * sections are Notes' own and the team's, which list different notes.
 */
export function usedCount(notes: readonly AboutSection[], uses: readonly KeptGroup[]): number | null {
  const others = uses.reduce((n, g) => n + g.sections.reduce((m, s) => m + s.total, 0), 0);
  return others ? others + notes.filter(isUse).reduce((n, s) => n + s.total, 0) : null;
}

export const usedTitle = (n: number): string => `Used in ${n.toLocaleString("en-US")} ${n === 1 ? "place" : "places"}`;

/** What an app would have listed, in a sentence. */
const HOLDS: Readonly<Record<string, string>> = { "dev.mini.canvas": "boards", "dev.mini.agent": "chats" };

/** What is missing from the list and why, one short sentence for each app; nothing when every app answered in full. */
export function missingWords(missing: readonly KeptMiss[]): string[] {
  const away = missing.filter((m) => m.reason === "absent");
  const both = away.length > 1 ? [`${away.map((m) => m.app).join(" and ")} are not on in this workspace, so ${away.map((m) => HOLDS[m.appId]).join(" and ")} are not listed.`] : [];
  return [...both, ...missing.filter((m) => !both.length || m.reason !== "absent").map((m) => {
    const what = HOLDS[m.appId] ?? "things";
    switch (m.reason) {
      case "absent": return `${m.app} is not on in this workspace, so ${what} are not listed.`;
      case "timeout": return `${m.app} did not answer in time, so ${what} may be missing.`;
      case "refused": return `A rule for ${m.app} says no to this, so ${what} are not listed.`;
      case "held": return `${m.app} is waiting for your answer in Requests, so ${what} are not listed yet.`;
      case "partial": return `${m.app} looked at your newest ${what} only, so older ones may be missing.`;
      default: return `${m.app} could not be read, so ${what} may be missing.`;
    }
  })];
}

/** Whether asking again could bring more. */
export const canRetry = (missing: readonly KeptMiss[]): boolean => missing.some((m) => m.reason === "timeout" || m.reason === "error" || m.reason === "malformed");
