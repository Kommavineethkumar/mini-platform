// "This page is out of date": a mark teammates find when they open the page, with the way to the one to use instead. What may be shared
// and what is believed is in core/teamOld.ts, the room in teamPages.ts, the dialog in ui/TeamOldDialog.tsx, the line over a page in
// ui/TeamOldNote.tsx, the list in ui/TeamOldPages.tsx.
import { TEAM_OLD_MAX, cleanOldWhy, newestPage, oldMark, samePage, type Address, type TeamOld, type TeamOldRow } from "./core/teamOld";
import { linkName } from "./core/teamLinks";
import { teamOffer, type Offer, type Refusal } from "./core/teamPages";
import type { Tab } from "./core/types";
import { normalizeWebUrl } from "./core/url";
import { mini } from "./mini";
import { putAway } from "./putAway";
import { tabs, uid } from "./state";
import { TEAM_CLOSED, askOfTeam, frontTeamPage, said, teamHere, teamLinks, teamOld, teamWhy } from "./teamPages";

/** What the dialog is about: a page, and what the team is told of it already. */
export const teamOldAsk = askOfTeam<{ offer: Offer; row?: TeamOldRow }>();

const REFUSED: Record<Refusal, string> = {
  private: "Pages in private tabs are not shared.",
  notWeb: "Only web pages can be marked for the team.",
  here: "Only this computer can open that page, so there is nothing to tell the team.",
};
const FULL = `The team has ${TEAM_OLD_MAX} pages marked as out of date already. Remove one, then mark this one.`;

export function askOldPage(p: { url: string; title: string; private?: boolean }): void {
  const offer = teamOffer(p);
  if (typeof offer === "string") { mini.ui.toast(REFUSED[offer]); return; }
  teamOldAsk.value = { offer, row: oldMark(teamOld.peek(), offer.url) };
}

/** The person's other tabs with a page the team could be given, the last used first: the newer page is mostly open beside the old one. */
export function newerOffers(url: string, max = 30): Offer[] {
  const out: Offer[] = [];
  for (const t of [...tabs.peek().tabs].sort((a, b) => b.lastActive - a.lastActive)) {
    const offer = t.private || t.agent ? "private" : teamOffer(t);
    if (typeof offer === "object" && !samePage(offer.url, url) && !out.some((o) => samePage(o.url, offer.url)) && out.push(offer) >= max) break;
  }
  return out;
}

/** The page somebody typed: an address, or a short name the team has. A sentence when it is neither. */
export function newerTyped(typed: string, old: string): Offer | string {
  const text = typed.trim(), name = /^go\//i.test(text) ? linkName(text) : null;
  const link = name ? teamLinks.peek().find((l) => l.name === name) : undefined;
  if (name && !link) return "The team has no short link with that name.";
  const url = link?.url ?? normalizeWebUrl(text), offer = url ? teamOffer({ url, title: link?.title ?? "" }) : "notWeb";
  if (offer === "here") return "Only this computer can open that page, so the team can’t use it.";
  if (typeof offer === "string") return "Type the address of a web page.";
  return samePage(offer.url, old) ? "That is the same page. Give the one to use instead." : offer;
}

/** Tell the team, or change what they are told. `row` is the mark the dialog showed. Answers why it did not happen, or null. */
export async function saveOldPage(offer: Offer, words: string, to: Address | undefined, row?: TeamOldRow): Promise<string | null> {
  const at = teamHere(), why = cleanOldWhy(words), changed = "Somebody has just changed this. Close it and look again.";
  if (!at?.self) return TEAM_CLOSED;
  const now = oldMark(teamOld.peek(), offer.url);
  if (now?.id !== row?.id || now?.at !== row?.at) return changed;
  if (!row && teamOld.peek().length >= TEAM_OLD_MAX) return FULL;
  const id = row?.id ?? `o:${uid("o")}`;
  const value: TeamOld = { v: 1, url: offer.url, title: offer.title, ...(why ? { why } : {}), ...(to ? { to: { url: to.url, title: to.title } } : {}), at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  try {
    await at.room.update(id, value, { ifSeq: at.room.get(id)?.seq ?? 0 });
    said(at.room, id, row ? "Saved." : "Teammates who open this page now see that it’s out of date.");
    return null;
  } catch (e) { return (e as { collabCode?: unknown } | null)?.collabCode === "collab_conflict" ? changed : teamWhy(e, "That was not saved.", FULL); }
}
export async function removeOldPage(id: string): Promise<string | null> {
  const at = teamHere(), was = at?.room.get(id)?.value;
  if (!at) return TEAM_CLOSED;
  if (!was || !("url" in was)) return null;
  // Two people who marked one page at the same moment have an entry each, drawn as one: with only the last gone, the first would be back.
  const same = at.room.entries().filter((e) => e.id.startsWith("o:") && "url" in e.value && samePage(e.value.url, was.url)).map((e) => e.id);
  try { await at.room.batch(same.map((x) => ({ op: "del", id: x }))); return null; } catch (e) { return teamWhy(e, "The page is still marked as out of date."); }
}

// ---------------------------------------------------------------- the line over the page

const away = putAway<TeamOldRow>("browser.teamOldSeen", TEAM_OLD_MAX * 4, (r) => `${r.id} ${r.at}`);
export const startTeamOld = away.read;
export const gotOldNote = away.got;
/** What teammates say of the page in this tab, until the person has dealt with it. */
export const oldNoteFor = (t: Tab | null | undefined): TeamOldRow | undefined => {
  const rows = teamOld.value;
  if (!rows.length || !t || t.private || t.agent) return undefined;
  const row = oldMark(rows, t.url);
  return row && !row.mine && away.isNew(row) ? row : undefined;
};
export const newerOf = (row: TeamOldRow): Address | undefined => newestPage(teamOld.value, row);
/** The page to use instead, in the tab that has it or in a new one beside this. */
export const openNewer = async (row: TeamOldRow): Promise<boolean> => { const to = newestPage(teamOld.peek(), row); return !!to && !!await frontTeamPage(to); };
