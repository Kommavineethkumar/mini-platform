// The next thing in the palette (labs.nextthing; state/nextThingStore.ts): one row, the suggestion of the moment, and
// "Not now" for it. commands.ts lists these and hands names starting `nextThing.` to `runNextThingCommand`. With the lab
// off, nothing to suggest, or Mise en place offering a desk (its row stands alone, as its card does), there are no rows and
// the names do nothing.
import { labNextThing } from "../state/labs";
import { words } from "../state/mise";
import { opensWords } from "../state/nextThing";
import { doNextThing, notNowNextThing, shownNextThing } from "../state/nextThingStore";
import { appName } from "../state/sidebar";
import { openOnStage } from "../state/stageMode";
import { paletteOpen } from "../state/store";

export const NEXT_DO = "nextThing.do";
export const NEXT_NOT_NOW = "nextThing.notNow";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

/** The palette's rows for the next thing now (none with the lab off or nothing to suggest). */
export function nextThingPaletteCommands(): Row[] {
  const t = labNextThing.value ? shownNextThing.value : null;
  if (!t) return [];
  const keywords = ["next thing", "the next thing", "next", "suggestion", "start page", "new tab", "labs", ...words(t.title)];
  return [
    { name: NEXT_DO, title: `The next thing: ${t.title}`, sub: `${t.because} ${opensWords(t, appName)}`, icon: "right", keywords, available: () => !!shownNextThing.value },
    { name: NEXT_NOT_NOW, title: "Not now for the next thing", sub: `Hide "${t.title}" for now; remembered on this device`, icon: "x", keywords: [...keywords, "not now", "dismiss", "hide"], available: () => !!shownNextThing.value },
  ];
}

/** Run `nextThing.do` or `nextThing.notNow`. False for a name that is not one, with the lab off, or with nothing to do. */
export function runNextThingCommand(name: string): boolean {
  if (!labNextThing.peek() || (name !== NEXT_DO && name !== NEXT_NOT_NOW)) return false;
  const t = shownNextThing.peek();
  if (!t) return false;
  paletteOpen.value = false;
  if (name === NEXT_NOT_NOW) notNowNextThing(t);
  else openOnStage(() => { void doNextThing(t); });
  return true;
}
