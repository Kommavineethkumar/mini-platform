// "Take notes beside this" for the tab in front (@mini/sdk/readingNote): the row that opens the page's note beside it, and
// "Add to “…”" for the words selected on the page. The Browser hands Notes the words and the page's address and title, and
// Notes keeps the choice and writes. The choice is Notes' own: here is only what it last answered.
//
// This is a place the Browser sends tab data out (docs/design/cross-app-flow.md). A private tab is refused before anything of it
// is read, and has no row. Notes is asked which pages have a note, and hears of a page only when it is one of those, or when the
// person presses a row here.
import { useEffect, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { addToTableWords, addToWords, readingNotes, type Reading, type ReadingNote, type ReadingNotes, type ReadingNotesHost } from "@mini/sdk/readingNote";
import { mini } from "./mini";
import { tabs } from "./state";
import { quietToast } from "./live";
import { keptAboutParams } from "./keptAbout";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, type PageActionSource } from "./integrations";

export { TAKE_NOTES } from "@mini/sdk/readingNote";

type TabLike = { url: string; title?: string; private?: boolean; agent?: boolean };
/** The page as Notes takes it, or null for a private tab, an agent's tab and a page not on the web. Reads `private` first. */
export function readingOfTab(tab: TabLike | null | undefined): Reading | null {
  if (!tab || tab.private || tab.agent) return null;
  return keptAboutParams(tab);
}

const heard = signal(0);
let live: ReadingNotes | undefined;
const notes = (): ReadingNotes => {
  if (!live) {
    live = readingNotes(mini as unknown as ReadingNotesHost, () => { heard.value++; });
    mini.on?.("context", () => { live?.forget(); heard.value++; });
  }
  return live;
};
/** Tests: start over. */
export function resetReadingNote(): void { live?.stop(); live = undefined; }

const tabOf = (id: string) => tabs.peek().tabs.find((t) => t.id === id);
const PRIVATE = "Private pages are not shared with other apps.";

/** "Take notes beside this": the page's note, beside the page. */
export function takeNotesBeside(tabId: string): void {
  const tab = tabOf(tabId);
  if (!tab) return;
  if (tab.private) { quietToast(PRIVATE); return; }
  const r = readingOfTab(tab);
  if (!r) { quietToast("Notes can be taken beside pages on the web."); return; }
  notes().open(r);
}

/** The rows for the page's note and for a reading table with a row for the page (labs, in Notes), each null when there is none. Asked as the menu opens. */
export function useAddTo(tabId: string, words: string | undefined): { note: string | null; table: string | null } {
  const r = words ? readingOfTab(tabs.value.tabs.find((t) => t.id === tabId)) : null, key = r && "url" in r ? r.url : "";
  const [note, setNote] = useState<ReadingNote | null>(null);
  void heard.value;
  useEffect(() => {
    let on = true;
    setNote(r ? notes().at(r) : null);
    if (r) void notes().look(r).then((n) => { if (on) setNote(n); }, () => {});
    return () => { on = false; };
  }, [key]);
  const table = r && words ? notes().table(r) : null;
  return { note: note ? addToWords(note) : null, table: table ? addToTableWords(table) : null };
}

/** Add the words to the page's note, or with `table` to its reading table. `source`: the page as it was when the menu opened. */
export async function addToNote(tabId: string, words: string, source?: PageActionSource, table = false): Promise<void> {
  const tab = tabOf(tabId);
  if (!tab) return;
  if (tab.private) { quietToast(PRIVATE); return; }
  const at = source ?? capturePageActionSource(tabId);
  if (!at || at.tabId !== tabId || !isCurrentPageActionSource(at)) { quietToast(pageActionChanged); return; }
  const r = readingOfTab(tab);
  if (!r || !words.trim()) { quietToast("Select some text on the page first."); return; }
  if (table) notes().addToTable(r, words); else await notes().add(r, words);
}
