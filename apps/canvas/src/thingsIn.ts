// The other ways a thing of another app comes to a board, beside the picker (docs/design/canvas-things.md, "Ways in"): a row dragged
// from Mini's sidebar (usePageDrop.ts), a link to an item that Mini copied, pasted, and an app's own "Put on a board" (handoff.ts).
// Each becomes the same card; this file says which thing it is, and asks the Board about tasks before they go down, since a sidebar
// lists the tasks of every project here and a link says no name.
import { itemLinkParts, type ItemLink } from "@mini/types/itemLink";
import type { RecordCard } from "@mini/types/recordCard";
import { recordOfKey } from "@mini/types/recordLinks";
import type { RowsInto, TakenRow } from "@mini/types/pageDrop";
import { BOARD_APP, readBoard, type BoardRead } from "./boardTasks";
import { keptTitle } from "./recordMove";
import { oneTitle, readThing, thingOfRow, THINGS, thingWords, type RecordThing, type Thing, type ThingPlace } from "./things";

/** The rows a board takes: any app's on the person's own, and on one other people can open only the Board's. */
export const rowsWanted = (shared: boolean): RowsInto => (shared ? [BOARD_APP] : "any");

const bare = (id: string | undefined): string => (id ?? "").slice((id ?? "").lastIndexOf("/") + 1);
/** The most links one paste makes cards of: what a drop hands over. */
export const LINKED_MAX = 20;
const TASK_KEY = /^task:(.+)$/;
/** What the board itself is, and every other one of the team's by name, for a link that says no title. */
export interface LinkPlace { here: ThingPlace; shared: boolean; board?: (key: string) => string | undefined }

/**
 * The things a pasted text names, when it is nothing but links to items in Mini, one to a line, all from this workspace; null for
 * any other text, which is then read as before. A link carries no title, so a card starts as "A note in Notes" where nobody here
 * knows better. On a board other people can open only links to tasks of its own Board and to records of the team's apps are cards.
 */
export function linkedThings(text: string, at: LinkPlace): Thing[] | null {
  if (text.length > 60_000 || !/^\s*mini:\/\/open/i.test(text)) return null;
  const rows = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  if (rows.length > LINKED_MAX) return null;
  const things = rows.map((row) => { const [only, more] = itemLinkParts(row); return only && !more && "link" in only && only.raw === row ? ofLink(only.link, at) : null; });
  return things.every((t): t is Thing => t !== null) ? things.filter((t, i) => things.findIndex((x) => JSON.stringify(x) === JSON.stringify(t)) === i) : null;
}

function ofLink(l: ItemLink, { here, shared, board }: LinkPlace): Thing | null {
  if (!l.workspace || l.workspace !== bare(here.workspace)) return null;
  const own = (l.project ?? "") === bare(here.project), task = l.app === BOARD_APP ? TASK_KEY.exec(l.key)?.[1] : undefined;
  // A record is all of the workspace's, whatever project the link was copied in.
  if (recordOfKey(l.key)) { const t = readThing({ kind: "record", app: l.app, key: l.key, title: "x", place: { workspace: here.workspace } }); return t && { ...t, title: `A record in ${thingWords(t).appName}` }; }
  if (own && task) return readThing({ kind: "task", id: task, title: "A task in Board", place: here });
  if (shared) return null;
  const at: ThingPlace = own ? here : { workspace: here.workspace, ...(l.project ? { project: l.project } : {}) };
  const item = readThing({ kind: "item", app: l.app, id: l.key, shared: true, title: "x", place: at });
  if (!item) return null;
  const { word, appName } = thingWords(item);
  return { ...item, title: (l.app === "dev.mini.canvas" && own && board?.(l.key)) || `${/^[aeiou]/i.test(word) ? "An" : "A"} ${word.toLowerCase()} in ${appName}` };
}

/** What was let go on the board, as things of this place. The rows that are no thing are left out. */
export const rowThings = (rows: readonly TakenRow[], here: ThingPlace): Thing[] =>
  rows.flatMap((r) => { const t = thingOfRow({ appId: r.app, id: r.id, kind: r.kind, title: r.title }); return t ? [{ ...t, place: here }] : []; });

export type Settled = { things: Thing[] } | { why: string };
/**
 * The things as they may go down, once the Board was asked about their tasks: a task gets the name it has there. One that is not on
 * this place's Board is of another project here (a team's sidebar lists them all): on the person's own board it is a card that opens
 * it there, and a shared board does not take it. `ask` answers with the Board's list, and is not called without a task. A record gets the
 * name it has now from `names`; one that can't be read keeps what its link said, and its card says why.
 */
export async function settleThings(given: readonly Thing[], o: { shared: boolean; team: boolean; ask: () => Promise<unknown>; names?: (records: readonly RecordThing[]) => Promise<ReadonlyMap<string, RecordCard>> }): Promise<Settled> {
  const records = given.filter((t): t is RecordThing => t.kind === "record"), names = records.length ? await o.names?.(records) : undefined;
  const things = given.map((t): Thing => { const r = t.kind === "record" ? names?.get(`${t.app} ${t.key}`) : undefined; return r ? { ...t, title: keptTitle(r), from: r.appName } as Thing : t; });
  if (!things.some((t) => t.kind === "task")) return { things: [...things] };
  const read: BoardRead | null = await o.ask().then(readBoard, () => null);
  if (!read && o.shared) return { why: "Board can't be read now, so nothing was added. Try again in a moment." };
  const out = things.flatMap((t): Thing[] => {
    const now = t.kind === "task" ? read?.tasks.get(t.id) : undefined;
    if (t.kind !== "task" || now) return [now?.title ? { ...t, title: oneTitle(now.title) } : t];
    // Also one that a long Board's list left out: its name may be from a project that not everyone here can see.
    if (o.shared) return [];
    if (!read?.whole) return [t];
    // A person's own Board has no other project: it was deleted, and its card says so.
    return o.team ? [{ kind: "item", app: BOARD_APP, id: `task:${t.id}`, shared: true, title: t.title, ...(t.place ? { place: t.place } : {}) }] : [t];
  });
  if (!out.length && !read?.whole) return { why: "Board has more tasks than Canvas can look through, so it could not tell that this one is from here. Nothing was added." };
  return out.length ? { things: out } : { why: `Only tasks from this board's own ${THINGS.task.appName} can go on a board other people can open.` };
}

/** "Note added to the board.", "3 cards added to the board." */
export const addedWords = (things: readonly Thing[]): string => {
  const [only] = things;
  return `${only && things.length === 1 ? thingWords(only).word : `${things.length} cards`} added to the board.`;
};
