// Settings › Labs, the groups and the find field: which labs sit under which app or part of Mini, and which of them match what
// was typed. Pure, so both are tested without the page (Labs.tsx draws them).
import { LAB_GUEST_APPS, LAB_PARTS, type LabPart } from "../../state/labPlaces";
import { LAB_APP_NAMES, LABS, labPlaceOf, type Lab, type LabId } from "../../state/labs";
import { labShort } from "../../state/labShort";
import { labTold } from "../../state/labsTold";
import { ROW_IDS } from "./search";

export interface LabGroup {
  /** The place's id: a part of Mini, or an app's id. */
  place: string;
  name: string;
  /** A part of Mini has an icon; an app has its own, by its id. */
  icon?: string;
  app?: string;
  labs: Lab[];
}

/** Row id (`data-setting`) for a lab, used by Settings search and by links. */
export const labRowId = (id: LabId): string => `lab-${id}`;
/** Row id of a group, so a link can open it: `labs-in-canvas`, `labs-in-sidebar`. */
export const labGroupId = (place: string): string => `labs-in-${place.slice(place.lastIndexOf(".") + 1)}`;

/** A lab that forgot to say its place is still listed, here. */
const NO_PLACE = "more";
const APP_NAMES: Record<string, string> = { ...LAB_APP_NAMES, ...LAB_GUEST_APPS };

/**
 * Every lab once, under its group: the parts of Mini in their own order, then the apps by name. In a group the labs that are
 * on for everyone come first, then the rest as the list has them. A group with no labs is left out.
 */
export function labGroups(labs: readonly Lab[] = LABS): { parts: LabGroup[]; apps: LabGroup[] } {
  const by = new Map<string, Lab[]>();
  for (const l of labs) {
    const place = labPlaceOf(l) ?? NO_PLACE;
    const at = by.get(place);
    if (at) at.push(l); else by.set(place, [l]);
  }
  const inOrder = (place: string): Lab[] => { const all = by.get(place) ?? []; return [...all.filter((l) => l.defaultOn), ...all.filter((l) => !l.defaultOn)]; };
  const parts: LabGroup[] = (Object.keys(LAB_PARTS) as LabPart[]).map((p) => ({ place: p, name: LAB_PARTS[p].name, icon: LAB_PARTS[p].icon, labs: inOrder(p) }));
  parts.push({ place: NO_PLACE, name: "Everything else", icon: "box", labs: inOrder(NO_PLACE) });
  const apps: LabGroup[] = Object.entries(APP_NAMES).sort(([, a], [, b]) => a.localeCompare(b)).map(([app, name]) => ({ place: app, name, app, labs: inOrder(app) }));
  return { parts: parts.filter((g) => g.labs.length), apps: apps.filter((g) => g.labs.length) };
}

/** How many labs an app has, for the link from its own settings. */
export const labCountFor = (app: string): number => LABS.filter((l) => labPlaceOf(l) === app).length;

/**
 * Labs that are easy to see at work, need nothing set up and are easy to turn off again: the page offers the first three that
 * can be used here to a person who has not moved a switch yet.
 */
export const TRY_FIRST: readonly LabId[] = ["tabcards", "pair", "measure", "words", "termdrop", "quiet"];

/** The other words Settings search knows each lab by ("stones" for Cairn), so an old name finds it here too. */
const OTHER_WORDS: ReadonlyMap<string, string> = (() => {
  const out = new Map<string, string>();
  for (const [word, row] of Object.entries(ROW_IDS.labs ?? {})) out.set(row, `${out.get(row) ?? ""} ${word}`);
  return out;
})();

/** Those words for one lab, in one string. */
export const labWords = (id: LabId): string => (OTHER_WORDS.get(labRowId(id)) ?? "").trim();

/** How well a lab matches: 0 is best (its name starts with the words), null is no match. Every word must be found somewhere. */
export function labScore(lab: Lab, groupName: string, query: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const name = lab.name.toLowerCase();
  if (name.startsWith(q)) return 0;
  const told = labTold(lab), fields = [name, labWords(lab.id), groupName.toLowerCase(), labShort(lab).toLowerCase(), told.where.toLowerCase(), told.sentence.toLowerCase()];
  let worst = 0;
  for (const word of q.split(/\s+/)) {
    const at = fields.findIndex((f) => f.includes(word));
    if (at < 0) return null;
    worst = Math.max(worst, at + 1);
  }
  return worst;
}

/** The groups with only the labs that match, the closest match first; groups and rows that match equally well keep their order. */
export function findLabs(groups: readonly LabGroup[], query: string, keep: (lab: Lab) => boolean = () => true): LabGroup[] {
  const hits = groups.flatMap((g) => {
    const labs = g.labs.flatMap((lab) => { const score = keep(lab) ? labScore(lab, g.name, query) : null; return score === null ? [] : [{ lab, score }]; });
    labs.sort((a, b) => a.score - b.score);
    const best = labs[0]?.score;
    return best === undefined ? [] : [{ best, group: { ...g, labs: labs.map((x) => x.lab) } }];
  });
  hits.sort((a, b) => a.best - b.best);
  return hits.map((h) => h.group);
}
