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
  /** Only for somebody who has company in the place in front: a person on their own has nobody to use it with. */
  shared?: true;
}

export const LAB_SETS: readonly LabSetInfo[] = [
  {
    id: "team", name: "Team", icon: "users", shared: true,
    gives: "Write a note together, comment on notes and code, share files, and see everyone's day, across Notes, Files, Editor, Reader and Schedule.",
    labs: ["teamnote", "notecomments", "notereads", "todowho", "sharedfiles", "linecomments", "edittogether", "teammarks", "everyonesday", "eventtasks"],
  },
  {
    id: "coding", name: "Coding", icon: "code",
    gives: "Run your project, go from an error to its line, run it again, then review and commit, across Terminal, Editor and Files.",
    labs: ["scripts", "runandfix", "afterfail", "runerrors", "repeatrun", "afterpull", "gitchanges", "commitfiles", "filesgit", "codeleftoff", "branchwork"],
  },
];

/** The sets this person is offered. */
export const setsFor = (company: boolean): readonly LabSetInfo[] => LAB_SETS.filter((s) => company || !s.shared);

/** Row id of a set (`data-setting`), for Settings search and links. */
export const labSetId = (id: string): string => `labs-set-${id}`;
/** Whether what was typed in the find field names the set. */
export const findsSet = (set: LabSetInfo, query: string): boolean => { const q = query.trim().toLowerCase(); return q.length > 1 && `${set.name} set`.toLowerCase().startsWith(q); };
