// A note put on the same board a second time (Notes, "Put on a board"): what of it is on the board already, so the person can add only
// what is new. Nothing is stored for this: a shape is the same note when it still has the same words and does not say it came from
// somewhere else. So words changed on either side since count as new, and what was deleted from the board does too. Pure.
import { sourceKey, type SourceRef } from "@mini/sdk";
import { withoutVotes, type BoardArrival } from "./handoff";
import { isBox, type Doc, type ShapeId } from "./model";

export interface Again {
  /** The shapes on the board that are in the note, and how many of its items they are. */
  shapes: ShapeId[];
  known: number;
  total: number;
  /** The note was longer than a board takes at once (boardHandoff.ts), so this is about the part that was sent. */
  cut: boolean;
  /** The same arrival with only the new items; null when there are none. */
  fresh: BoardArrival | null;
}

const plain = (s: string): string => withoutVotes(s).replace(/\s+/g, " ").trim();

/**
 * How much of `h` is on the board, or null when it was not put there before. A few words in common ("Next week") are no sign of that: one
 * item has to be there with the very place it came from, or half of them by their words.
 */
export function againOn(h: BoardArrival, doc: Doc, sourceOf: (id: ShapeId) => SourceRef | null): Again | null {
  const here = new Map<string, { id: ShapeId; from: string }[]>();
  for (const [id, s] of doc) {
    if (!isBox(s) || s.kind === "frame" || !s.text) continue;
    const words = plain(s.text), from = sourceOf(id), row = { id, from: from ? sourceKey(from) : "" }, had = here.get(words);
    if (!words) continue;
    if (had) had.push(row); else here.set(words, [row]);
  }
  const shapes = new Set<ShapeId>(), fresh: BoardArrival["groups"] = [];
  let known = 0, total = 0, sure = false;
  for (const g of h.groups) {
    const left = g.items.flatMap((text, i) => {
      const source = g.sources?.[i] ?? null, from = source ? sourceKey(source) : "";
      const same = (here.get(plain(text)) ?? []).filter((r) => !from || !r.from || r.from === from);
      total++;
      if (!same.length) return [{ text, source }];
      known++;
      for (const r of same) { shapes.add(r.id); sure ||= !!from && r.from === from; }
      return [];
    });
    if (left.length) fresh.push({ title: g.title, items: left.map((l) => l.text), ...(left.some((l) => l.source) ? { sources: left.map((l) => l.source) } : {}) });
  }
  if (!known || !(sure || known * 2 >= total)) return null;
  const about = `Only what is new. ${known === 1 ? "1 note was" : `${known} notes were`} on this board already.`;
  return { shapes: [...shapes], known, total, cut: !!h.about, fresh: fresh.length ? { ...h, about: [h.about, about].filter(Boolean).join("\n"), groups: fresh } : null };
}

/** The line under the notice: what is here, and what adding would add. */
export function againWords(a: Again): string {
  if (!a.fresh) return a.cut ? "All of this note that fits on a board is on this one already." : "All of this note is on this board already.";
  const left = a.total - a.known;
  return `${a.known} of its ${a.total} notes are on this board already. ${left} ${left === 1 ? "is" : "are"} new or changed.`;
}
