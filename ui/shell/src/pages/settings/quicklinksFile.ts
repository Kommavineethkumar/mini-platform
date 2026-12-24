// Settings › General › Quicklinks: a file of quicklinks to keep or give to someone, read back in without touching the ones already here,
// and a few to start with. Pure: Quicklinks.tsx picks and saves the files.
import { parseQuicklinks, type Quicklink } from "../../state/quicklinks";

export const QUICKLINKS_FILE = "mini-quicklinks.json";
/** Fifty links at their longest are far below this; a larger file is something else. */
export const QUICKLINKS_FILE_MAX = 256 * 1024;

/** Offered while there are none. Nothing is added, and no site is asked for anything, until one is pressed. */
export const STARTERS: readonly Quicklink[] = [
  { title: "Wikipedia", url: "https://en.wikipedia.org/w/index.php?search={query}" },
  { title: "Maps", url: "https://www.openstreetmap.org/search?query={query}" },
  { title: "YouTube", url: "https://www.youtube.com/results?search_query={query}" },
  { title: "Translate", url: "https://translate.google.com/?sl=auto&text={query}" },
];

export const quicklinksText = (links: readonly Quicklink[]): string => `${JSON.stringify({ quicklinks: links }, null, 2)}\n`;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const count = (n: number) => `${n} ${n === 1 ? "quicklink" : "quicklinks"}`;

/**
 * What a file adds to the quicklinks that are here: one whose name is taken is left out, since the name is what a person types, and
 * so is one with no web address or past the most Mini keeps. `said` says all of it in one line.
 */
export function readQuicklinks(text: string, here: readonly Quicklink[]): { add: Quicklink[]; said: string } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { add: [], said: "This is not a file of quicklinks." }; }
  const list = Array.isArray(raw) ? raw : (raw as { quicklinks?: unknown } | null)?.quicklinks;
  if (!Array.isArray(list)) return { add: [], said: "This is not a file of quicklinks." };
  if (!list.length) return { add: [], said: "There are no quicklinks in this file." };
  const add: Quicklink[] = [];
  let taken = 0, bad = 0, over = 0;
  for (const one of list) {
    const [link] = parseQuicklinks([one]);
    if (!link) bad++;
    else if ([...here, ...add].some((x) => same(x.title, link.title))) taken++;
    else if (parseQuicklinks([...here, ...add, link]).length <= here.length + add.length) over++;
    else add.push(link);
  }
  return { add, said: [
    add.length ? `Added ${count(add.length)}.` : "Nothing was added.",
    taken ? `${count(taken)} ${taken === 1 ? "has a name" : "have names"} you already use.` : "",
    bad ? `${count(bad)} ${bad === 1 ? "has" : "have"} no web address Mini can open.` : "",
    over ? `There is no room for ${over} more.` : "",
  ].filter(Boolean).join(" ") };
}
