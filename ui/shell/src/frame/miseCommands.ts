// Mise en place in the palette (labs.mise; state/miseStore.ts): a quiet "Set the desk for …" row for each proposal of the
// moment (none while the start page suggests something else first), and "Put the panes back" for 10 minutes after one was set up. commands.ts lists these with the saved layouts and
// hands the `mise:` prefix to `runMiseCommand`. With the lab off there are no rows and the names do nothing.
import { labMise } from "../state/labs";
import { miseApps, words } from "../state/mise";
import { canPutBack, miseProposals, putBackMise, setUpMise } from "../state/miseStore";
import { shownMise } from "../state/nextThingStore";
import { appName } from "../state/sidebar";
import { openOnStage } from "../state/stageMode";
import { paletteOpen } from "../state/store";

export const MISE_PREFIX = "mise:";
export const MISE_PUT_BACK = "mise.putBack";
/** At most this many desks in the palette. */
export const MISE_ROWS = 3;

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

/** The palette's Mise rows now (none with the lab off). */
export function misePaletteCommands(): Row[] {
  if (!labMise.value) return [];
  const rows: Row[] = (shownMise.value ? miseProposals.value.slice(0, MISE_ROWS) : []).map((p) => ({
    name: `${MISE_PREFIX}${p.key}`, title: p.title, sub: `${p.because} Opens ${miseApps(p.layout, appName)}.`, icon: "columns",
    keywords: ["desk", "set the desk", "set the desk for", "set up", "mise en place", "prepare", "arrange", "panes", "meeting", "next thing", "suggestion", "labs", ...words(p.name)],
    available: () => labMise.value,
  }));
  if (canPutBack.value) rows.push({ name: MISE_PUT_BACK, title: "Put the panes back", sub: "Undo what Mini set up, back to the panes you had", keywords: ["put back", "undo", "desk", "mise en place", "restore", "panes"], icon: "refresh", available: () => canPutBack.value });
  return rows;
}

/** Run `mise:<key>` or `mise.putBack`. False for a name that is not one (or with the lab off). */
export function runMiseCommand(name: string): boolean {
  if (!labMise.peek()) return false;
  if (name === MISE_PUT_BACK) { paletteOpen.value = false; putBackMise(); return true; }
  if (!name.startsWith(MISE_PREFIX)) return false;
  const p = miseProposals.peek().find((x) => x.key === name.slice(MISE_PREFIX.length));
  if (!p) return false;
  paletteOpen.value = false;
  openOnStage(() => { setUpMise(p); });
  return true;
}
