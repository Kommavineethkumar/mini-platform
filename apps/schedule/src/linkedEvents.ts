// What an event is called, for links between items of different apps (developer/linked-items.md): its name and when it is, never its
// notes or who is on it. An event only this person can see has a key of its own kind (`mineKey`), and is told to the person alone,
// or to whoever the settings let read those. Otherwise the answer is the same as for an event that is not there. Pure.
import { linkedItems, mineId, mineKey, parseLinkedAsk, type LinkedItem } from "@mini/sdk/linked";
import { occurrenceOf, whenWords } from "./oneEvent";
import type { Stored } from "./model";
import { clean } from "./reminders";

export const eventLinkKey = (s: Pick<Stored, "id" | "private">): string => (s.private ? mineKey(s.id) : s.id);

export function linkedEvents(stored: readonly Stored[], input: unknown, now: number, includePrivate: boolean): { items: LinkedItem[] } {
  const ask = parseLinkedAsk(input), keys = "keys" in ask ? new Set(ask.keys.map((k) => mineId(k) ?? k)) : null;
  const found = stored.flatMap((s) => {
    if ((s.private && !includePrivate) || (keys && !keys.has(s.id))) return [];
    const at = occurrenceOf(s, undefined, now)?.value;
    // An event that is for everyone now, or only for this person again, keeps its id: a link made before still means it.
    return at ? [{ key: eventLinkKey(s), was: [eventLinkKey({ id: s.id, private: !s.private })], title: clean(s.value.title, 120) || "An event", kind: "Event", detail: whenWords(at.start, at.end), state: at.end <= now ? { label: "Over" } : at.start <= now ? { label: "Now", tone: "ok" as const } : { label: "Ahead", tone: "progress" as const }, at }] : [];
  });
  // What is to come, the soonest first, then what is over, the latest first.
  const ahead = (e: { at: { end: number } }) => e.at.end > now;
  found.sort((a, b) => Number(ahead(b)) - Number(ahead(a)) || (ahead(a) ? a.at.start - b.at.start : b.at.start - a.at.start));
  return linkedItems(input, found);
}
