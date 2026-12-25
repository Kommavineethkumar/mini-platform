// What an invite says, in words, before anybody joins with it. Pure: the read is state/door.ts, the screen JoinInvite.tsx.
// Everything named here was typed by somebody at the team, so it is cut to a line and drawn as text.
import { ROLE_LABEL, isOrgRole } from "../../../../../apps/portal/src/perms";
import type { InvitePreview, PreviewResult } from "../../state/door";

/** Where a join stands. `use`: it can be joined with. `used`: somebody has, so whoever it was signs in. `stop`: it cannot be used. */
export type InviteStage =
  | { stage: "link" }
  | { stage: "reading" }
  | { stage: "use"; preview: InvitePreview }
  | { stage: "used"; preview: InvitePreview }
  | { stage: "stop"; title: string; sub: string; /** The one next step: read the same link again, or give another. */ next: "again" | "other" };

const line = (v: string | undefined, max = 60): string => {
  const t = (v ?? "").replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  return [...t].length > max ? `${[...t].slice(0, max - 1).join("")}…` : t;
};
const list = (xs: string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

export const orgName = (p: InvitePreview): string => line(p.org.name);
/** Who to ask about it. */
export const inviterName = (p: InvitePreview | undefined): string => line(p?.inviter?.name ?? p?.inviter?.email) || "the person who invited you";

const hostOf = (portal: string): string => { try { return new URL(portal).host; } catch { return portal; } };

/** What came back from the portal, as a stage. */
export function stageOf(r: PreviewResult, portal: string, online = true): InviteStage {
  const host = hostOf(portal);
  if (!r.ok) {
    if (r.why === "unknown") return { stage: "stop", next: "other", title: "This link does not work", sub: `${host} knows no such invite. Check that you copied the whole link, or ask for a new one.` };
    if (r.why === "busy") return { stage: "stop", next: "again", title: "Too many tries just now", sub: `${host} asked Mini to wait. Try again in a minute.` };
    if (r.why === "odd") return { stage: "stop", next: "again", title: "Mini could not read this invite", sub: `${host} gave an answer Mini does not understand. Try again in a while.` };
    return online ? { stage: "stop", next: "again", title: `Mini could not reach ${host}`, sub: "Your team’s server did not answer. Some teams’ servers only answer on the office network or a VPN." }
      : { stage: "stop", next: "again", title: "You are offline", sub: "Connect to the internet, then try again. Mini keeps the link." };
  }
  const p = r.preview, who = inviterName(p);
  if (p.status === "expired") return { stage: "stop", next: "other", title: "This invite has expired", sub: `Ask ${who} for a new link to ${orgName(p)}, then paste it here.` };
  if (p.status === "revoked") return { stage: "stop", next: "other", title: "This invite was taken back", sub: `Ask ${who} if you should still join ${orgName(p)}. A new link would work here.` };
  if (p.status === "accepted") return { stage: "used", preview: p };
  return { stage: "use", preview: p };
}

/** "Priya Raman invited you to Fernhill". */
export function invitedTitle(p: InvitePreview): string {
  const who = line(p.inviter?.name ?? p.inviter?.email);
  return who ? `${who} invited you to ${orgName(p)}` : `Join ${orgName(p)}`;
}
/** "You will work in Garden plans, as a member." What they were asked into, and what they can do there. */
export function invitedTo(p: InvitePreview): string {
  const places = [...p.workspaces, ...(p.workspaces.length ? [] : p.projects)].map((w) => line(w.name));
  const as = isOrgRole(p.role) ? `as ${/^[AEIOU]/.test(ROLE_LABEL[p.role]) ? "an" : "a"} ${ROLE_LABEL[p.role].toLowerCase()}` : "";
  const where = places.length > 3 ? `${places[0]}, ${places[1]} and ${places.length - 2} more` : list(places);
  return where ? `You will work in ${where}${as ? `, ${as}` : ""}.` : as ? `You join ${as}.` : "Joining takes a name and a password.";
}
/** Their note, on one line. */
export const invitedNote = (p: InvitePreview): string => line(p.message, 240);

export const usedSub = (p: InvitePreview): string => `If that was you, sign in to ${orgName(p)} with the password you chose. If not, ask ${inviterName(p)} for a new link.`;
/** The one thing a person joining a team wonders about. */
export const privateLine = (org: string): string => `Your own workspace stays on this computer. Nobody at ${line(org)} can see it.`;
