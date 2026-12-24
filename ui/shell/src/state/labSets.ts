// Labs that belong together but live in several apps, so Settings › Labs can offer them as one set (pages/settings/LabSet.tsx). A set
// is only a list: it has no switch of its own and keeps nothing. Each lab stays in its own app's group too, with the same switch.
// Pure words and ids, so the page, the search and the tests read the same list. docs/design/labs-page.md.
import type { LabId } from "./labs";

export interface LabSetInfo {
  id: string;
  /** The job a person does with it. Never an app's name: the app has a group of its own on the page. */
  name: string;
  icon: string;
  /** What a person gets with the whole set on, in one or two short sentences. A lab that sends words to a model, or presses something
      on a website by itself, is said here: one press turns all of them on, so nobody should have to open the set to learn that. */
  gives: string;
  /** Other everyday words Settings search and the command bar find it by. */
  words: readonly string[];
  /** In the order the work goes, not the order of the apps. */
  labs: readonly LabId[];
  /** Only for somebody who has company in the place in front: a person on their own has nobody to use it with. */
  shared?: true;
}

/** At most six, the rows of one card (docs/dev/SIMPLE_FIRST.md), and only labs that are finished. */
export const LAB_SETS: readonly LabSetInfo[] = [
  {
    id: "team", name: "Team", icon: "users", shared: true,
    gives: "Write a note together, comment on notes and code, share files, and see everyone's day, across Notes, Files, Editor, Reader and Schedule.",
    words: [],
    labs: ["teamnote", "notecomments", "notereads", "todowho", "sharedfiles", "linecomments", "edittogether", "teammarks", "everyonesday", "eventtasks"],
  },
  {
    id: "papers", name: "Papers and files", icon: "folder",
    gives: "See files, turn photos into a PDF, fill in and sign it, and clear out copies.",
    words: ["Paperwork", "Papers", "Forms and documents"],
    labs: ["filepreviews", "cleanpapers", "pdfpages", "fillsign", "zipfiles", "picturesready", "clearcopies"],
  },
  {
    id: "web", name: "Pages on the web", icon: "globe",
    gives: "Compare, translate and save pages. Mini presses no on cookie notices for you. Translating sends a page's words to your AI model.",
    words: ["Web pages", "Websites", "Reading the web"],
    labs: ["translate", "comparepages", "collectpage", "player", "darkpages", "cookienotices"],
  },
  {
    id: "day", name: "Plan my day", icon: "cal",
    gives: "Pick what to do today, find time for it, focus on it, and wrap up in the evening.",
    words: ["Plan the day", "My day", "Daily planning"],
    labs: ["plantoday", "fittasks", "plannednext", "siteswait", "wrapup"],
  },
  {
    id: "notes", name: "Notes and lists", icon: "note",
    gives: "Templates, lists and pictures in your notes. Asking your notes and rewording send the words they need to your AI model.",
    words: ["Note taking", "Writing notes"],
    labs: ["notetemplates", "keptlists", "notepictures", "tableask", "asknotes", "reword"],
  },
  {
    id: "coding", name: "Coding", icon: "code",
    gives: "Run your project, go from an error to its line, then review and commit.",
    words: ["Programming", "Developer switches"],
    labs: ["scripts", "runandfix", "afterfail", "runerrors", "repeatrun", "afterpull", "gitchanges", "commitfiles", "filesgit", "codeleftoff", "branchwork"],
  },
];

/** The sets this person is offered. */
export const setsFor = (company: boolean): readonly LabSetInfo[] => LAB_SETS.filter((s) => company || !s.shared);

/** Row id of a set (`data-setting`), for Settings search and links. */
export const labSetId = (id: string): string => `labs-set-${id}`;
/** Every name of every set a person on their own is offered, and the row it opens, for Settings search. */
export const LAB_SET_WORDS: Readonly<Record<string, string>> = Object.fromEntries(setsFor(false).flatMap((s) => [s.name, `${s.name} set`, ...s.words].map((w) => [w, labSetId(s.id)])));
/** Whether what was typed in the find field or the command bar names the set, from its start. */
export const findsSet = (set: LabSetInfo, query: string): boolean => {
  const q = query.trim().toLowerCase();
  return q.length > 1 && [`${set.name} set`, ...set.words].some((w) => w.toLowerCase().startsWith(q));
};
