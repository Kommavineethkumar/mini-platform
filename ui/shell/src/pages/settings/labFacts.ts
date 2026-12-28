// What a lab's own page says beside its sentence: the apps it works with, what to know before turning it on, the set it is in, and where
// its button leads. Read from what the lab already says about itself, so nothing here has to be kept in step by hand. Pure.
import { LAB_ASKS } from "../../state/labAsks";
import { LAB_SETS } from "../../state/labSets";
import { BROWSER_APP, LAB_APP_NAMES, READER_APP, labById, labPlaceOf, type Lab } from "../../state/labs";
import { labTold } from "../../state/labsTold";
import { SETTINGS_NAV, sectionPath } from "./nav";

export interface LabApp { id: string; name: string }
const APPS: readonly LabApp[] = Object.entries(LAB_APP_NAMES).map(([id, name]) => ({ id, name }));

/**
 * The apps a lab touches: the one it is in first, then those its words name. An app's name is a plain word too ("Notes you pin"), so it
 * counts only with a capital inside a sentence, never as a sentence's first word.
 */
export function labApps(lab: Lab): LabApp[] {
  const place = labPlaceOf(lab), told = labTold(lab), text = `${told.sentence} ${told.where}`;
  const named = APPS.filter((a) => {
    // "Reader" in a Browser lab is the browser's own reading view.
    if (a.id === place || (a.id === READER_APP && place === BROWSER_APP)) return false;
    for (const m of text.matchAll(new RegExp(`\\b${a.name}\\b`, "g"))) if (m.index > 0 && !/[.!?:›"“]\s*$/.test(text.slice(0, m.index))) return true;
    return false;
  });
  const needs = labById(lab.alsoNeeds as Lab["id"]), more = needs && labPlaceOf(needs);
  const all = [...APPS.filter((a) => a.id === place), ...named, ...APPS.filter((a) => a.id === more)];
  return all.filter((a, i) => all.findIndex((b) => b.id === a.id) === i);
}

const KNOW: Record<string, string> = {
  record: "It starts keeping a record as soon as it is on.",
  share: "Other people, or your other devices, can see something from it.",
  reach: "It lets an agent, an app or a phone do more than before.",
};
/** What a person should know before they turn it on; empty for most labs. */
export function labKnow(lab: Lab): string[] {
  return LAB_ASKS.flatMap((a) => (a.labs.includes(lab.id) ? [KNOW[a.id] ?? `${a.name}.`] : []));
}
/** The sets it is part of, by name. */
export const labSetNames = (lab: Lab): string[] => LAB_SETS.filter((s) => s.labs.includes(lab.id)).map((s) => s.name);

/** Where in Mini the lab shows, when that is a place a button can lead to. */
export type LabWay = { kind: "app"; id: string; name: string } | { kind: "palette" } | { kind: "library" } | { kind: "settings"; section: string; path: string };
export function labWay(lab: Lab, canOpen: (appId: string) => boolean): LabWay | undefined {
  const { where } = labTold(lab);
  const at = /^Settings › ([^,.:(]+)/.exec(where)?.[1]?.trim();
  if (at) {
    const tab = SETTINGS_NAV.flatMap((i) => i.tabs).find((t) => t.section !== "labs" && sectionPath(t.section) && (at === sectionPath(t.section) || at.startsWith(`${sectionPath(t.section)} ›`)));
    if (tab) return { kind: "settings", section: tab.section, path: sectionPath(tab.section) ?? tab.label };
  }
  if (/^(?:The )?command bar/i.test(where)) return { kind: "palette" };
  if (/^(?:The )?Library\b/.test(where)) return { kind: "library" };
  const app = APPS.find((a) => a.id === labPlaceOf(lab));
  return app && canOpen(app.id) ? { kind: "app", ...app } : undefined;
}
