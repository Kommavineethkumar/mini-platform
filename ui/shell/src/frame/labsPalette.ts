// The command bar finds a lab by its name (or an older word for it) and opens Settings › Labs on its switch. At most three rows,
// only once three letters are typed, and only for labs that can be used here, so two hundred experiments never crowd the bar.
// A set of labs (state/labSets.ts) is found by its names the same way, and comes first.
// It opens the switch and never turns it: what a lab does is said beside it there.
import { LABS, labNeeds } from "../state/labs";
import { findsSet, labSetId, setsFor } from "../state/labSets";
import { sharedPlace } from "../state/teamSize";
import { labShort } from "../state/labShort";
import type { PaletteItem } from "../state/rank";
import { apps, boot } from "../state/store";
import { labRowId, labWords } from "../pages/settings/labsGroups";

export const LAB_ROWS_MAX = 3;

/** The words each lab is found by: they are the same for every key, so they are read once. */
let names: { lab: (typeof LABS)[number]; name: string; other: string; starts: string[] }[] | null = null;
const labNames = () => (names ??= LABS.map((lab) => {
  const name = lab.name.toLowerCase(), other = labWords(lab.id).toLowerCase();
  return { lab, name, other, starts: ` ${name} ${other}`.split(/[^\p{L}\p{N}]+/u) };
}));

/** What the switch for all of Labs is found by; one of `NAMES_LABS` has to be among the words typed, or "all" and "turn on" would find it. */
const ALL_WORDS = ["all", "labs", "features", "turn", "on", "enable", "every", "experiments", "experimental"], NAMES_LABS = ["labs", "experiment"];

export function labPaletteItems(query: string): PaletteItem[] {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return [];
  const sets = setsFor(!!sharedPlace.value).filter((s) => findsSet(s, q)).map((s): PaletteItem => ({
    id: `labset:${s.id}`, kind: "setting", title: `Labs · ${s.name}`, sub: s.gives, keywords: [query.trim()], icon: s.icon,
    data: { route: "settings/labs", row: labSetId(s.id) },
  }));
  const words = q.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const everything = words.length > 1 && words.every((w) => ALL_WORDS.some((s) => s.startsWith(w))) && words.some((w) => NAMES_LABS.some((s) => w.startsWith(s.slice(0, 3))));
  const all: PaletteItem[] = everything ? [{ id: "lab:all", kind: "setting", title: "Labs · All Labs features", sub: "Turn on every Labs feature at once", keywords: [query.trim()], icon: "wand", data: { route: "settings/labs", row: "labs-all" } }] : [];
  const here = boot.value.state === "ready" || apps.value.length ? new Set(apps.value.filter((a) => a.enabled !== false).map((a) => a.id)) : null;
  const hits = labNames().flatMap(({ lab, name, other, starts }) => {
    // Every typed word starts a word of the name or of its other names: a match in the middle of a word is noise in the bar.
    if (!words.every((w) => starts.some((s) => s.startsWith(w))) || labNeeds(lab, here)) return [];
    return [{ lab, at: name.startsWith(q) ? 0 : name.includes(q) ? 1 : other.includes(q) ? 2 : 3 }];
  });
  const first = [...all, ...sets].slice(0, LAB_ROWS_MAX);
  return [...first, ...hits.sort((a, b) => a.at - b.at).slice(0, LAB_ROWS_MAX - first.length).map(({ lab }): PaletteItem => ({
    id: `lab:${lab.id}`, kind: "setting", title: `Labs · ${lab.name}`, sub: labShort(lab), keywords: [query.trim()], icon: "wand",
    data: { route: "settings/labs", row: labRowId(lab.id) },
  }))];
}
