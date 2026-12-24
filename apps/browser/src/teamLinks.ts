// "Short link for this page": a name the team types in place of an address, "go/handbook". What a name may be and what is believed is
// in core/teamLinks.ts, the room in teamPages.ts, the dialog in ui/TeamLinkDialog.tsx, the list in ui/TeamLinks.tsx.
//
// A name opens one page for everybody, so a name that is taken is pointed elsewhere only when the person was shown where it leads now.
import { effect, signal } from "@preact/signals";
import type { CollabOp } from "@mini/sdk";
import { TEAM_LINKS_MAX, linkId, linkName, linkWords, type TeamLink, type TeamLinkRow } from "./core/teamLinks";
import { teamOffer, type Offer, type Refusal } from "./core/teamPages";
import { mini } from "./mini";
import { TEAM_CLOSED, said, teamHere, teamLinks, teamPagesStatus, teamWhy } from "./teamPages";

/** What the dialog is about: a page, and the link being changed when there is one. */
export const teamLinkAsk = signal<{ offer: Offer; row?: TeamLinkRow } | null>(null);

const REFUSED: Record<Refusal, string> = {
  private: "Pages in private tabs are not shared.",
  notWeb: "Only web pages can have a short link.",
  here: "Only this computer can open that page, so a short link would not work for the team.",
};
const FULL = `The team has ${TEAM_LINKS_MAX} short links already. Remove one, then add this one.`;

export function askTeamLink(p: { url: string; title: string; private?: boolean }): void {
  const offer = teamOffer(p);
  if (typeof offer === "string") { mini.ui.toast(REFUSED[offer]); return; }
  teamLinkAsk.value = { offer };
}
export const editTeamLink = (row: TeamLinkRow): void => { const offer = teamOffer(row); if (typeof offer === "object") teamLinkAsk.value = { offer, row }; };

/**
 * Give the page a name, or change the name of the person's own link. `over` is the link the dialog said has this name now: any other
 * one there is left alone. Answers why it did not happen, or null.
 */
export async function saveTeamLink(offer: Offer, typed: string, over: TeamLinkRow | undefined, row?: TeamLinkRow): Promise<string | null> {
  const at = teamHere(), name = linkName(typed);
  if (!at?.self) return TEAM_CLOSED;
  if (!name) return "Give it a name of letters or digits.";
  const id = linkId(name), has = teamLinks.peek().find((r) => r.id === id);
  if (has && has.id !== row?.id && (has.id !== over?.id || has.at !== over.at)) return `Somebody has just used ${linkWords(name)} for another page.`;
  if (row && !at.room.get(row.id)) return "Somebody removed this link.";
  if (!has && !row && teamLinks.peek().length >= TEAM_LINKS_MAX) return FULL;
  const value: TeamLink = { v: 1, url: offer.url, title: offer.title, at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  // A new name for a link is one change, so nobody finds both or neither.
  const ops: CollabOp<TeamLink, never>[] = [{ op: "set", id, value }, ...(row && row.id !== id ? [{ op: "del" as const, id: row.id }] : [])];
  try { await at.room.batch(ops); said(at.room, id, `Teammates can type ${linkWords(name)} now.`); return null; } catch (e) { return teamWhy(e, "The link was not saved.", FULL); }
}
export async function removeTeamLink(id: string): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  if (!at.room.get(id)) return null;
  try { await at.room.remove(id); return null; } catch (e) { return teamWhy(e, "The link was not removed."); }
}

/** What was asked in one workspace is not saved in another. */
export const startTeamLinks = (): (() => void) => effect(() => { if (teamPagesStatus.value !== "ready") teamLinkAsk.value = null; });
