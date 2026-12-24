// What stands on the timelines of a board, as dates for the person's Schedule (`dates.items`, developer/dates-items.md; Labs,
// `labsBoardTime`). Read from the board each time Schedule asks and kept nowhere: a note moved on the board is on its new day there the
// next time. Only a thing's first line, its days and the timeline's name are given, and never what else is written on it. Pure; the
// worker reads the rooms.
import { DATES_LIMITS, type DateItem } from "@mini/sdk/dates";
import { offBoard } from "./layerFlags";
import { linkParams, type LinkPlace } from "./links";
import { buildTree, isShapeId, textOf, validShape, type Doc, type Shape, type ShapeId } from "./model";
import { daysOf, plusDays, TIMELINE_NAME, timelineOf } from "./timeline";
import { thingOf } from "./things";

/** A board as this device keeps it: the ids and the stored entries of its room. Tombstones and what the board itself would refuse are left out. */
export function docOf(ids: readonly string[], entries: readonly unknown[]): Doc {
  const doc = new Map<ShapeId, Shape>();
  for (const [i, id] of ids.entries()) {
    const e = entries[i] as { value?: unknown; tomb?: unknown } | null | undefined;
    if (e && typeof e === "object" && e.tomb !== true && isShapeId(id) && validShape(id, e.value) === null) doc.set(id, e.value as Shape);
  }
  return doc;
}

const firstLine = (text: string | undefined): string => (text ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
const upTo = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * The dated things of one board. `board` is one of the person's own boards, or null for the one of the workspace or project. What has
 * no words has nothing to say in a calendar, and what is hidden on the board stays hidden. A thing keeps its id when it moves to
 * another day, so Schedule can offer to move the time that was set aside for it.
 */
export function timelineDates(doc: Doc, board: string | null, place: LinkPlace | null): DateItem[] {
  if (![...doc.values()].some((s) => timelineOf(s))) return [];
  const tree = buildTree(doc), off = offBoard(doc, tree), out: DateItem[] = [];
  for (const [frame, f] of doc) {
    if (!timelineOf(f) || off.has(frame)) continue;
    const name = upTo(firstLine(textOf(f)) || TIMELINE_NAME, DATES_LIMITS.detail);
    for (const id of tree.children.get(frame) ?? []) {
      // A card of an event is in Schedule already, on its own day.
      if (thingOf(doc.get(id), false)?.kind === "event") continue;
      const days = off.has(id) ? null : daysOf(doc, tree, id), title = days && upTo(firstLine(textOf(doc.get(id))), DATES_LIMITS.title), params = title ? linkParams([id], board, place) : null;
      if (!days || !title || !params) continue;
      // Schedule takes at most a year and a day in one piece; the first year of a longer one is still true.
      const last = plusDays(days.day, DATES_LIMITS.spanDays - 1);
      // biome-ignore lint/complexity/useMathMinMax: these are days in words ("2027-01-04"), not numbers
      const until = days.until > last ? last : days.until;
      out.push({ id: board ? `${board}/${id}` : id, title, day: days.day, ...(until > days.day ? { until } : {}), detail: name, open: { view: "main", params } });
    }
  }
  return out;
}
