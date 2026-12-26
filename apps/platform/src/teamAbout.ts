// What people of the workspace write about themselves, for an agent (docs/design/project-starters.md, "Meet your team"): what they do,
// how to reach them, their usual hours and what is good to know. Only what each person wrote; the same room and check as the shell's
// aboutStore.ts. teamPeople.ts says it with each person, teamKnows.ts finds somebody by it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { fieldOf, parseAbout, thereNow, type About, type Hours } from "@mini/types/aboutPeople";
import { CORE_APP, parseCoreDoc } from "@mini/types/coreRoom";
import { orgPath, portal, type Place } from "./team";

/** Their usual hours on their own clock ("09:00"), what that clock shows now, and whether it is within the hours. */
export interface HoursThere { from: string; to: string; zone: string; now: string; inside: boolean }
/** What someone wrote about themselves. Each part is absent when they did not write it. */
export interface Wrote { does?: string; reach?: string; note?: string; hours?: HoursThere }

function hoursThere(h: Hours, now: number): HoursThere | null {
  const there = thereNow(h, now);
  return there && { from: fieldOf(h.from), to: fieldOf(h.to), zone: h.zone, now: fieldOf(there.at), inside: there.inside };
}
function wrote(a: About, now: number): Wrote {
  const hours = a.hours && hoursThere(a.hours, now);
  return { ...(a.does && { does: a.does }), ...(a.reach && { reach: a.reach }), ...(a.note && { note: a.note }), ...(hours && { hours }) };
}
/** By person, with the name they wrote under. The room is the workspace's, also from a project. */
export async function abouts(ctx: WorkerCtx, at: Place, now: number): Promise<Map<string, { name: string; wrote: Wrote }>> {
  const doc = parseCoreDoc(await portal(ctx, "GET", orgPath(at, `collab/workspace/${encodeURIComponent(at.workspace)}/${CORE_APP}/about`)));
  return new Map(doc.entries.flatMap((e) => { const a = parseAbout(e); return a ? [[a.who, { name: a.name, wrote: wrote(a, now) }] as const] : []; }));
}
/** By person, only the hours, as they wrote them. */
export async function hoursBy(ctx: WorkerCtx, at: Place): Promise<Map<string, Hours>> {
  const doc = parseCoreDoc(await portal(ctx, "GET", orgPath(at, `collab/workspace/${encodeURIComponent(at.workspace)}/${CORE_APP}/about`)));
  return new Map(doc.entries.flatMap((e) => { const a = parseAbout(e); return a?.hours ? [[a.who, a.hours] as const] : []; }));
}
const fold = (v: string): string => v.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** What someone does, or what is good to know about them, holds every word of `about`. */
export function doesIt(w: Wrote, about: string): boolean {
  const want = fold(about).split(/[^\p{L}\p{N}]+/u).filter(Boolean), said = fold(`${w.does ?? ""} ${w.note ?? ""}`);
  return want.length > 0 && want.every((x) => said.includes(x));
}
