// "Find what was said" (saidFound.ts): what is looked through, in which order, and how it is found.
import { describe, expect, it } from "vitest";
import { outcomeId, readLeft, stepId } from "../src/cameOfIt";
import type { Person, ScheduleEvent } from "../src/model";
import { allSaid, findSaid, saidWhere } from "../src/saidFound";
import { homesOf, pointId, readTalk, tickId, type TalkEntry } from "../src/talk";

const at = (d: number, h = 10) => new Date(2024, 1, d, h).getTime();
const me: Person = { id: "u1", name: "Rico" }, ben: Person = { id: "u3", name: "Bén" };
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const events = new Map<string, ScheduleEvent>([
  ["w", { title: "Weekly", kind: "meeting", start: at(5), end: at(5, 11), host: me, attendees: [ben], repeat: "weekly" }],
  ["r", { title: "Review", kind: "review", start: at(7), end: at(7, 11), host: me, attendees: [ben] }],
]);
const e = (id: string, value: Record<string, unknown>, by = "u1"): TalkEntry => ({ id, seq: 1, by, at: 1, value }) as unknown as TalkEntry;
const place = (event: string, d: number) => ({ event, start: at(d), of: events.get(event)?.start, at: d, name: "Rico" });
const entries = [
  e(pointId(key(1), "u1"), { text: "Launch date", ...place("w", 5) }), e(tickId(pointId(key(1), "u1")), { done: true }), e(outcomeId(pointId(key(1), "u1"), at(5)), { text: "The 14th", about: "Launch date", ...place("w", 5) }),
  e(pointId(key(2), "u1"), { text: "Café for the launch", ...place("w", 12) }), e(stepId(key(3), "u1"), { text: "Book the launch room", who: ben, ...place("r", 7) }),
  e(pointId(key(4), "u1"), { text: "Of an event that is gone", event: "x", start: at(5), of: at(5), at: 1, name: "Rico" }),
];
const all = allSaid(readTalk(entries, events), readLeft(entries, homesOf(entries, events), new Map(), at(20)), events);
const found = (q: string) => findSaid(all, q).map((s) => s.text);

describe("what was said", () => {
  it("is read from the latest meeting on; a point that came to something stands with its decision", () => {
    expect(all.map((s) => [s.kind, s.text, s.day])).toEqual([["point", "Café for the launch", "2024-02-12"], ["step", "Book the launch room", "2024-02-07"], ["decided", "The 14th", "2024-02-05"]]);
    expect(all.map((s) => saidWhere(s, "u1"))).toEqual([expect.stringMatching(/^To talk about in Weekly, .*12/), expect.stringMatching(/^Next step for Bén, from Review, .*7/), expect.stringMatching(/^Decided in Weekly, .*5/)]);
    expect(all.map((s) => saidWhere(s, "u3"))[1]).toMatch(/^Next step for you, from Review/);
  });
  it("is found by every word, in any order, without accents, also by what a decision was about or whose step it is", () => {
    expect(found("launch")).toEqual(["Café for the launch", "Book the launch room", "The 14th"]);
    expect(found("DATE launch")).toEqual(["The 14th"]);
    expect(found("cafe")).toEqual(["Café for the launch"]);
    expect(found("ben room")).toEqual(["Book the launch room"]);
    expect([found("l"), found("  "), found("launch budget")]).toEqual([[], [], []]);
  });
});
