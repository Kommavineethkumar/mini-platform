// "Note about this site for the team": a word that teammates find when they open the site. What may be shared and what is believed is in
// core/teamSites.ts, the room in teamPages.ts, the dialog in ui/TeamSiteDialog.tsx, the line over a page in ui/TeamSiteNote.tsx, the
// list in ui/TeamSites.tsx. Which notes somebody has dealt with is kept on their own computer and told to nobody.
import { effect } from "@preact/signals";
import { TEAM_SITES_MAX, cleanSiteNote, notesOn, runOut, siteName, siteOffer, type TeamSiteNote, type TeamSiteRow } from "./core/teamSites";
import type { Refusal } from "./core/teamPages";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { putAway } from "./putAway";
import { uid } from "./state";
import { TEAM_CLOSED, askOfTeam, said, teamHere, teamPagesStatus, teamSites, teamWhy } from "./teamPages";

/** What the dialog is about: a site, and the note being changed when there is one. */
export const teamSiteAsk = askOfTeam<{ site: string; nearby: boolean; row?: TeamSiteRow }>();

const REFUSED: Record<Refusal, string> = {
  private: "Sites in private tabs are not shared.",
  notWeb: "Only sites on the web can have a note.",
  here: "Only this computer can open that site, so there is nothing to tell the team.",
};
const FULL = `The team has ${TEAM_SITES_MAX} site notes already. Remove one, then add this one.`;

export function askSiteNote(p: { url: string; private?: boolean }): void {
  const offer = siteOffer(p);
  if (typeof offer === "string") { mini.ui.toast(REFUSED[offer]); return; }
  teamSiteAsk.value = offer;
}
export const editSiteNote = (row: TeamSiteRow): void => { const offer = siteOffer({ url: row.site }); if (typeof offer === "object") teamSiteAsk.value = { ...offer, row }; };

/** Write the note, or change the person's own. Answers why it did not happen, or null. */
export async function saveSiteNote(site: string, words: string, until: number | undefined, row?: TeamSiteRow): Promise<string | null> {
  const at = teamHere(), text = cleanSiteNote(words);
  if (!at?.self) return TEAM_CLOSED;
  if (!text) return "Write something first.";
  if (row && !at.room.get(row.id)) return "Somebody removed this note.";
  if (!row && teamSites.peek().length >= TEAM_SITES_MAX) return FULL;
  const id = row?.id ?? `s:${uid("s")}`;
  const value: TeamSiteNote = { v: 1, site, text, at: Date.now(), ...(until === undefined ? {} : { until }), by: { id: at.self.id, name: at.self.name } };
  try { await at.room.update(id, value); said(at.room, id, row ? "Saved." : `Teammates see it when they open ${siteName(site)}.`); return null; } catch (e) { return teamWhy(e, "The note was not saved.", FULL); }
}
export async function removeSiteNote(id: string): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  if (!at.room.get(id)) return null;
  try { await at.room.remove(id); return null; } catch (e) { return teamWhy(e, "The note was not removed."); }
}

// ---------------------------------------------------------------- what the person has dealt with, kept on this computer

/** A note that was changed since is a new one. */
const away = putAway<TeamSiteRow>("browser.teamSitesSeen", TEAM_SITES_MAX * 4, (r) => `${r.id} ${r.at}`);

const none: readonly TeamSiteRow[] = [];
/** The teammates' notes for the site in this tab that the person has not dealt with. */
export const siteNotesFor = (t: Tab | null | undefined): readonly TeamSiteRow[] => {
  const known = away.ready(), rows = teamSites.value;
  return !known || !rows.length || !t || t.private || t.agent ? none : notesOn(rows, t.url, Date.now()).filter((r) => !r.mine && away.isNew(r));
};
export const gotSiteNote = away.got;

export function startTeamSites(): () => void {
  away.read();
  // My notes that have run out go when the list opens.
  return effect(() => {
    if (teamPagesStatus.value !== "ready") return;
    const at = teamHere();
    if (at?.self && at.room.status === "live") for (const id of runOut(teamSites.peek(), Date.now())) void at.room.remove(id).catch(() => { /* next time */ });
  });
}
