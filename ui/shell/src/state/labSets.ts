// Labs that belong together but live in several apps, so Settings › Labs can offer them as one set (pages/settings/LabSet.tsx). A set
// is only a list: it has no switch of its own and keeps nothing. Each lab stays in its own app's group too, with the same switch.
// Pure words and ids, so the page, the search and the tests read the same list. docs/design/labs-page.md.
import type { LabId } from "./labs";

export interface LabSetInfo {
  id: string;
  name: string;
  icon: string;
  /** What a person gets with the whole set on, in one sentence. */
  gives: string;
  /** In the order the work goes, not the order of the apps. */
  labs: readonly LabId[];
}

export const LAB_SETS: readonly LabSetInfo[] = [
  {
    id: "coding", name: "Coding", icon: "code",
    gives: "Run your project, go from an error to its line, run it again, then review and commit, across Terminal, Editor and Files.",
    labs: ["scripts", "runandfix", "afterfail", "runerrors", "repeatrun", "gitchanges", "commitfiles", "filesgit", "codeleftoff", "branchwork"],
  },
];

/** Row id of a set (`data-setting`), for Settings search and links. */
export const labSetId = (id: string): string => `labs-set-${id}`;
/** Whether what was typed in the find field names the set. */
export const findsSet = (set: LabSetInfo, query: string): boolean => { const q = query.trim().toLowerCase(); return q.length > 1 && `${set.name} set`.toLowerCase().startsWith(q); };
