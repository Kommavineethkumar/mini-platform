// Kin (labs.kin, round two hundred and twenty-two): the palette (⌘K) opened while a found row has the sidebar's focus. A page an
// Agent run cited, a file it made or changed and a note it made or changed are rows of their own under their chat, and each
// opens from its row's menu; the palette listed them only for the chat in front of the focused pane (roomsCommands.ts
// `kinPageTargets`, `kinFileTargets`, `kinNoteTargets`), because a found row has no pane of its own. So a person who had moved
// the keyboard to "queue.ts" in the sidebar and pressed ⌘K met a palette that knew nothing of the row they were on. Now, as the
// palette opens, it notes the sidebar row that had the keyboard (`holdFoundFocus`, read from the element that had the focus,
// once), and only when that row is a found row its menu would offer to open; the palette then lists that row's open action
// and, with nothing typed, leads with it ("From the sidebar"), so Return opens it.
//
// Only while Kin is on: with the lab off nothing is read but the switch, and nothing is kept. Only a row the row's own menu
// would offer (`foundPageMenu`, `foundFileMenu`, `foundNoteMenu`): never a private row, a stand-in, a private Agent, another
// app's row, the chat itself, a tab, or a file or note without the Editor or Notes. What is kept is the row's key, in memory, while
// the palette is open (`releaseFoundFocus` as it closes); nothing is stored, sent or asked, and no effect or subscription is
// added. Tested in rooms.kinFoundFocusPalette.ui.test.ts.
import { labKin } from "../../state/labs";
import { entries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { foundFileMenu } from "./kinFoundFile";
import { foundNoteMenu } from "./kinFoundNote";
import { foundPageMenu } from "./kinFoundPage";

/** The key of the palette's group that leads with the held row's open action ("From the sidebar"). */
export const KIN_FOCUS_GROUP_KEY = "kin:focus";

/** What a found row opens: a page in the Browser, a file in the Editor, or a note in Notes. */
export type FoundKind = "page" | "file" | "note";

/** The key of the found row the sidebar's focus was on as the palette opened, while it is open; null otherwise. */
let held: string | null = null;

/** What a found row offers to open, as its own menu would, or null for any other row (and with the lab off). */
export function foundKindOf(e: SbEntry): FoundKind | null {
  if (foundPageMenu(e)) return "page";
  if (foundFileMenu(e)) return "file";
  if (foundNoteMenu(e)) return "note";
  return null;
}

/**
 * The palette is opening and `el` had the focus: keep the found row it sits in, if it is one its menu would offer to open.
 * Anything else (another row, a thread's line, a field, the page) keeps nothing. With the lab off nothing is read.
 */
export function holdFoundFocus(el: Element | null, rows: readonly SbEntry[] = entries.peek()): void {
  held = null;
  if (!labKin.peek() || !el) return;
  const key = el.closest<HTMLElement>(".sb-item[data-entry]")?.dataset.entry;
  if (!key) return;
  const e = rows.find((x) => keyOf(x) === key);
  if (e && foundKindOf(e)) held = key;
}

/** The palette has closed: keep nothing. */
export function releaseFoundFocus(): void {
  held = null;
}

/**
 * The found row the sidebar's focus was on as the palette opened, looked for again among `rows` now, or null: with the lab off,
 * when none was held, when it has gone, or when its menu would no longer offer to open it.
 */
export function heldFoundRow(rows: readonly SbEntry[] = entries.peek()): SbEntry | null {
  if (!held || !labKin.peek()) return null;
  const key = held;
  const e = rows.find((x) => keyOf(x) === key);
  return e && foundKindOf(e) ? e : null;
}
