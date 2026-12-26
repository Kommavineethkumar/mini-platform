// The quiet word at the right end of a launcher row: what kind of thing it is. Pure.
import { namedGroupKey } from "./named";
import { SETTING_GROUP_TITLE } from "../palette/settingWords";
import { BUTTON_ROW } from "../../state/buttonRows";
import { KIND_TITLE, type PaletteItem, type PaletteKind } from "../../state/rank";

const WORD: Record<PaletteKind, string> = {
  calc: "Calculator", quicklink: "Link", launch: "Command", action: "Action", app: "App", view: "View", setting: "Setting",
  clipboard: "Copied text", tiling: "Window", sysapp: "App", system: "Command",
  tab: "Tab", bookmark: "Bookmark", teampage: "Team page", history: "Visited page", recent: "File", chat: "Chat", note: "Note", file: "File",
  task: "Task", recipe: "Recipe", bot: "Bot", verb: "Action", agent: "Agent", web: "Web",
  event: "Event", document: "Document", notebook: "Page", capital: "Capital", session: "Session", routine: "Routine", folder: "Folder",
  shared: "Shared item", thing: "Item", live: "Creative", typed: "Command",
};
/** Rows of the wide "view" kind that are something plainer, by how their id starts. */
const BY_ID: readonly (readonly [string, string])[] = [["get:", "App"], ["snippet:", "Snippet"], ["text:", "Text tool"], ["symbol:", "Symbol"], ["command:", "Command"], ["page:", "Page"], ["theme:", "Theme"], ["view:", "View"], ["glance:reminder:", "Reminder"], ["reminder:", "Reminder"], ["kept:", "Search"]];

/** The word for `it`, or null where it would say nothing new: a row that is not one of a kind (an answer, an undo), one whose
 *  second line is the word already, and, with nothing typed, one under a heading that names the kind. */
export function kindWord(it: PaletteItem, heading?: string, typed = true): string | null {
  if (it.id.startsWith("line:")) return null; // One line of a file or note, under its name.
  if (it.id.startsWith("quick:new-")) return null; // Under "New" (palette/make.ts), where the others have no word either.
  if (it.id.startsWith(BUTTON_ROW)) return null; // Its second line says so.
  if (it.kind === "shared" && it.id.startsWith("team-decision:")) return "Decision";
  const word = it.id.startsWith("typed:look:") ? "App" : it.kind === "view" ? BY_ID.find(([start]) => it.id.startsWith(start))?.[1] : WORD[it.kind];
  if (!word || it.sub === word || it.id === "agent:here") return null;
  return !typed && heading !== undefined && (heading === KIND_TITLE[it.kind] || heading === `${word}s` || heading === SETTING_GROUP_TITLE) ? null : word;
}

/** Fewer rows than this under a kind's name do not need it: each has the word at its end, and the heading takes the room of a result. */
const HEADING_FROM = 3;
/** With something typed, a short group of one kind stands without its heading. Groups that say more than the kind keep theirs. */
export function needsNoHeading(g: { kind: PaletteKind; key?: string; title: string; items: readonly PaletteItem[] }, typed: boolean): boolean {
  const plain = !g.key || g.key === namedGroupKey(g.kind) || g.key === `${g.kind}:more`;
  return typed && plain && g.title === KIND_TITLE[g.kind] && g.items.length < HEADING_FROM && g.items.every((i) => kindWord(i, g.title) !== null || i.sub === WORD[i.kind]);
}
