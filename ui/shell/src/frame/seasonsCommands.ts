// Seasons in the palette (labs.seasons; state/seasonsStore.ts): "Change season to …" for each season that is not on, the
// schedule's offer (said only while the start page makes it), "Go back to …" while there is a step back, and "Edit seasons". commands.ts lists these with the
// saved layouts and hands the `season:` prefix to `runSeasonsCommand`. With the lab off there are no rows and the names
// do nothing.
import { labSeasons } from "../state/labs";
import { words } from "../state/mise";
import { shownSeasonOffer } from "../state/nextThingStore";
import { scheduleText } from "../state/seasons";
import { WORDS, activeSeason, backTo, goBackSeason, seasonOffer, seasonWhyNow, seasonsState, turnOnSeason } from "../state/seasonsStore";
import { openCore, paletteOpen } from "../state/store";

export const SEASON_PREFIX = "season:";
export const SEASON_BACK = "season.back";
export const SEASON_EDIT = "season.edit";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const KEYS = ["season", "seasons", "mode", "change season", "switch season", "work", "weekend", "labs"];

/** The palette's Seasons rows now (none with the lab off). */
export function seasonsPaletteCommands(): Row[] {
  if (!labSeasons.value) return [];
  const on = activeSeason.value;
  const offer = shownSeasonOffer.value;
  const rows: Row[] = seasonsState.value.seasons.filter((s) => s.id !== on?.id).map((s) => ({
    name: `${SEASON_PREFIX}${s.id}`, title: `Change season to ${s.name}`,
    sub: offer?.season.id === s.id ? `Your schedule offers it now (${scheduleText(s, WORDS.clock)}).` : `Schedule: ${scheduleText(s, WORDS.clock)}. ${on ? `${on.name} is on now.` : "No season is on now."}`,
    icon: "cal", keywords: [...KEYS, ...words(s.name)], available: () => labSeasons.value,
  }));
  const back = backTo.value;
  if (back !== undefined) rows.push({ name: SEASON_BACK, title: `Go back to ${back ? back.name : "no season"}`, sub: "Put back what the last change of season changed", icon: "refresh", keywords: [...KEYS, "go back", "undo", "previous season"], available: () => backTo.value !== undefined });
  rows.push({ name: SEASON_EDIT, title: "Edit seasons", sub: `${seasonWhyNow.value.title}. Name seasons, their rooms, start page, quiet and schedule`, icon: "gear", keywords: [...KEYS, "edit", "schedule", "settings"], available: () => labSeasons.value });
  return rows;
}

/** Run `season:<id>`, `season.back` or `season.edit`. False for a name that is not one (or with the lab off). */
export function runSeasonsCommand(name: string): boolean {
  if (!labSeasons.peek()) return false;
  if (name === SEASON_EDIT) { paletteOpen.value = false; openCore("seasons"); return true; }
  if (name === SEASON_BACK) { paletteOpen.value = false; void goBackSeason(); return true; }
  if (!name.startsWith(SEASON_PREFIX)) return false;
  const id = name.slice(SEASON_PREFIX.length);
  if (!seasonsState.peek().seasons.some((s) => s.id === id)) return false;
  paletteOpen.value = false;
  void turnOnSeason(id, seasonOffer.peek()?.season.id === id ? "schedule" : "hand");
  return true;
}
