import { describe, expect, it } from "vitest";
import { withText } from "../src/eventsText";
import { listEvents } from "../src/agentEvents";
import type { Stored } from "../src/model";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(24, 8);
const stored = (id: string, title: string, start: number, end: number, isPrivate = false): Stored =>
  ({ id, private: isPrivate, value: { title, kind: "meeting", start, end, host: { id: "u1", name: "Rico" }, attendees: [] } }) as unknown as Stored;
const words = (list: Stored[], input: unknown = {}, includePrivate = false) => withText(listEvents(list, input, NOW, { includePrivate, incomplete: false }));

describe("the schedule in words", () => {
  it("puts events under their day, in local time, and says no more than the list", () => {
    const out = words([
      stored("a", "Stand-up\n# not a heading", at(24, 10), at(24, 10, 45)),
      stored("b", "Therapy", at(24, 12), at(24, 13), true),
      stored("c", "Night train", at(25, 22), at(26, 6, 30)),
    ]);
    expect(out.count).toBe(3);
    expect(out.text).toBe("Thu 24 Dec\n- 10:00–10:45 Stand-up # not a heading\n- 12:00–13:00 A private event\n\nFri 25 Dec\n- 22:00–Sat 26 Dec 06:30 Night train");
    expect(out.text).not.toContain("Therapy");
  });
  it("says when there is nothing, when there is more, and what went wrong", () => {
    expect(words([])).toMatchObject({ count: 0, text: "Nothing on your schedule from Thu 24 Dec to Wed 30 Dec." });
    expect(words([], { from: "2026-12-24", to: "2026-12-24" }).text).toBe("Nothing on your schedule on Thu 24 Dec.");
    expect(words([stored("a", "A", at(24, 10), at(24, 11)), stored("b", "B", at(24, 12), at(24, 13))], { limit: 1 }).text).toMatch(/- 10:00–11:00 A\n\nThere is more on your schedule/);
    expect(words([], { from: "soon" }).text).toBe("Give the days as YYYY-MM-DD, for example 2026-03-14.");
  });
});
