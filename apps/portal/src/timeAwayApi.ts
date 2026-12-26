// What the Portal keeps about time away (docs/PORTAL_API.md, "Time away"). Each person writes only their own.
import { portalRequest } from "./portal";
import { entryOf, parseRead, type Away, type AwayDraft, type AwayRead } from "./timeAway";

const at = (org: string, id?: string) => `/orgs/${encodeURIComponent(org)}/time-away${id ? `/${encodeURIComponent(id)}` : ""}`;
const body = (d: AwayDraft) => ({ from: d.from, until: d.until, fromNoon: d.fromNoon, untilNoon: d.untilNoon, note: d.note.trim(), coverId: d.cover || null });

export const readAway = async (org: string): Promise<AwayRead> => parseRead(await portalRequest("GET", at(org)));
/** The Portal answers the same days sent twice with the entry that is there, so a try after a lost answer is safe. */
export const addAway = async (org: string, d: AwayDraft): Promise<Away | null> => entryOf(await portalRequest("POST", at(org), body(d)));
export const changeAway = async (org: string, id: string, d: Partial<AwayDraft>): Promise<Away | null> => {
  const { cover, note, ...days } = d;
  return entryOf(await portalRequest("PATCH", at(org, id), { ...days, ...(note === undefined ? {} : { note: note.trim() }), ...(cover === undefined ? {} : { coverId: cover || null }) }));
};
export const cancelAway = (org: string, id: string): Promise<unknown> => portalRequest("DELETE", at(org, id));
/** Whoever covers has seen it, or cannot do it. */
export const answerCover = (org: string, id: string, answer: "seen" | "cannot"): Promise<unknown> => portalRequest("POST", `${at(org, id)}/cover`, { answer });
