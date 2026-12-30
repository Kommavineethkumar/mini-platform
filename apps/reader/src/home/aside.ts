// What the person keeps on a PDF, put away whole or brought back, when another document has its path now (another.ts). It goes to a path
// of its own, as with a file that was renamed (carry.ts, carryMarks.ts), and from there it comes back by itself to the document it was
// made on, wherever that is opened. Every tool's marks go, on or off: one that is turned on later must not show them on the wrong pages.
// The pin stays: it is the person's way to this path. Fetched when needed.
import { bookmarksOf, moveBookmarks, type Shelf } from "../bookmarks";
import { loadCite, moveCite, updateCite } from "../cite/kept";
import { pathId, type PlaceKv } from "../filePlace";
import { readStudy, studyKey } from "../study/model";
import { asidePath } from "./another";
import { carryOver, type CarryKv } from "./carry";
import { carryMarks, keepsMarks } from "./carryMarks";
import type { MarkLabs } from "./markLabs";

const ALL: MarkLabs = { passed: true, sitting: true, paper: true, dates: true, drawn: true };
/** `study`, `on`: only what these tools keep, as far as the person can see it; without them, everything. */
export async function marked(kv: CarryKv, ws: string, account: string | undefined, path: string, study = true, on: MarkLabs = ALL): Promise<boolean> {
  return (study && readStudy(await kv.get(studyKey(ws, path), ws)).excerpts.length > 0)
    || (await bookmarksOf({ kv: kv as PlaceKv, workspace: ws, account, id: await pathId(path) } satisfies Shelf)).length > 0
    || await keepsMarks(kv, ws, path, on);
}
/** A place for the marks at `path` that holds nothing yet. */
export async function freeAside(kv: CarryKv, ws: string, account: string | undefined, path: string, taken: ReadonlySet<string>): Promise<string> {
  for (let n = 1; ; n++) { const at = asidePath(path, n); if (!taken.has(at) && !(await marked(kv, ws, account, at))) return at; }
}
/** Everything kept at `from` goes to `to`. Rejects, with everything where it was, when some of it cannot be read or does not go. */
export async function moveAll(kv: CarryKv, ws: string, account: string | undefined, from: string, to: string): Promise<() => Promise<void>> {
  const undo: (() => Promise<unknown>)[] = [], back = async () => { for (const u of undo.reverse()) await u(); };
  try {
    const c = await carryOver(kv, ws, from, to, { study: true, title: "", pin: false });
    undo.push(c.undo);
    if (c.left) throw new Error("left");
    undo.push((await carryMarks(kv, ws, from, to, ALL)).undo);
    undo.push((await moveBookmarks({ kv: kv as PlaceKv, workspace: ws, account }, await pathId(from), await pathId(to))).undo);
    // The details for its reference are those of the other document. Nothing leads from here to there: this path has a PDF of its own.
    const was = await loadCite(kv, ws, from);
    if (was.own || was.given || was.found) { undo.push((await moveCite(kv, ws, from, to)).undo); await updateCite(kv, ws, from, ({ to: _to, ...k }) => k); }
    return back;
  } catch (e) { await back(); throw e; }
}
