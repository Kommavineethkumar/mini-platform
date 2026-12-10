// Labs, Ask from where it asked (browse.html#ask-where), round twenty-three: "Your answer is remembered per site and left behind
// as a small mark, on the button and in the address." A task's yes already leaves a mark in the address (ui/AskMarks.tsx); a
// lasting answer (Always allow, Always block, a remembered Allow or Block) left none, and a request it settled was answered with
// no sign at all. These are the pure words and rules for that mark and for the moment it settles a request. They decide nothing:
// what a site may do still comes only from the answers the person gave (pages.ts `autoAnswer`).
import { markNoun } from "./askAnchor";

export type Decision = "allow" | "deny";
export interface SiteMark { permission: string; decision: Decision }

/** How long the address says a request was settled by an earlier answer. */
export const AS_BEFORE_MS = 8000;

/** A request an earlier, lasting answer settled without asking (pages.ts `autoAnswer`), for the address to say so for a moment. */
export interface AnsweredAsBefore { tabId: string; origin: string; permissions: string[]; decision: Decision; at: number }

const listed = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const nouns = (perms: readonly string[]) => [...new Set(perms.map(markNoun))];

/**
 * The marks for a site's lasting answers, from the remembered answers of one origin: allowed ones first, then the ones not
 * allowed, each in the order kept, one per permission name (location once for geolocation and location). At most `max`.
 */
export function siteMarks(answers: Readonly<Record<string, Decision>> | undefined, max = 4): SiteMark[] {
  if (!answers) return [];
  const out: SiteMark[] = [];
  const seen = new Set<string>();
  for (const want of ["allow", "deny"] as const) {
    for (const [permission, decision] of Object.entries(answers)) {
      if (decision !== want) continue;
      const n = markNoun(permission);
      if (seen.has(n)) continue;
      seen.add(n);
      out.push({ permission, decision });
    }
  }
  return out.slice(0, max);
}

/** The mark's words: "Camera allowed, location not allowed for meet.example.com. Site information changes them". */
export function siteMarkLabel(marks: readonly SiteMark[], host: string): string {
  const yes = nouns(marks.filter((m) => m.decision === "allow").map((m) => m.permission));
  const no = nouns(marks.filter((m) => m.decision === "deny").map((m) => m.permission));
  const parts = [yes.length ? `${listed(yes)} allowed` : "", no.length ? `${listed(no)} not allowed` : ""].filter(Boolean);
  return `${cap(parts.join(", "))} for ${host}. Site information changes ${marks.length === 1 ? "it" : "them"}`;
}

/** True while the address still says a request was settled as before (`AS_BEFORE_MS`). */
export const asBeforeFresh = (hit: Pick<AnsweredAsBefore, "at"> | null | undefined, now: number): boolean =>
  !!hit && now - hit.at >= 0 && now - hit.at < AS_BEFORE_MS;

/** The few words beside the mark while it is fresh. */
export const asBeforeShort = (d: Decision): string => (d === "allow" ? "Allowed as before" : "Not allowed as before");

/** The sentence said once to screen readers: "meet.example.com asked for your camera again. Allowed, as you chose before. …". */
export function asBeforeLine(hit: Pick<AnsweredAsBefore, "permissions" | "decision">, host: string): string {
  const what = listed(nouns(hit.permissions));
  return `${host} asked for ${what ? `your ${what}` : "a permission"} again. ${hit.decision === "allow" ? "Allowed" : "Not allowed"}, as you chose before. The mark in the address changes it.`;
}
