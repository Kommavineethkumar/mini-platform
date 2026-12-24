// Which meeting a sent thing is for (readyFor.ts): what it opens later, and which meetings are offered.
import { describe, expect, it } from "vitest";
import type { Occurrence, Person, ScheduleEvent, Stored } from "../src/model";
import { READY_MOST, readyChoices, readyWhen, thingSent } from "../src/readyFor";

const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" };
// Monday 5 February 2024.
const at = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const ev = (id: string, title: string, start: number, end: number, more: Partial<ScheduleEvent> = {}, isPrivate = false): Stored =>
  ({ id, value: { title, kind: "meeting", start, end, host: me, attendees: [asha], ...more }, private: isPrivate, readOnly: false });
const mine = (o: Occurrence) => o.value.host.id === me.id;
const titles = (list: Occurrence[]) => list.map((o) => `${o.value.title} ${o.day}`);

describe("what a sent item opens later", () => {
  const back = { view: "main", params: { noteId: "n1" } };
  it("is the way back in its own app, or the page it was about", () => {
    expect(thingSent({ app: "dev.mini.notes", title: "Launch plan", back })).toEqual({ title: "Launch plan", what: { kind: "view", app: "dev.mini.notes", ...back } });
    expect(thingSent({ app: "dev.mini.articles", title: "News", back, url: "https://a.example/n" })?.what).toEqual({ kind: "view", app: "dev.mini.articles", ...back });
    expect(thingSent({ app: "dev.mini.notes", title: "News", url: "https://a.example/n" })?.what).toEqual({ kind: "page", url: "https://a.example/n" });
  });
  it("is the page and not the tab when Browser sent it", () => {
    expect(thingSent({ app: "dev.mini.browser", title: "Spec", back: { view: "main", params: { tabId: "t1" } }, url: "https://a.example/spec" })?.what).toEqual({ kind: "page", url: "https://a.example/spec" });
  });
  it("is nothing for plain words, and for an address that is not a public page", () => {
    expect(thingSent({ app: "dev.mini.agent", title: "Words" })).toBeNull();
    expect(thingSent({ app: "dev.mini.agent", title: "Here", url: "http://localhost:3000/" })).toBeNull();
    expect(thingSent(null)).toBeNull();
  });
});

describe("which meetings are offered", () => {
  const now = at(5, 10, 30);
  it("those on now and ahead that are the person's, soonest first, and a series once", () => {
    const events = [
      ev("w", "Weekly", at(1, 9), at(1, 10), { repeat: "weekly" }), ev("n", "Now", at(5, 10), at(5, 11)), ev("p", "Past", at(5, 9), at(5, 10)),
      ev("t", "Theirs", at(5, 12), at(5, 13), { host: asha, attendees: [] }), ev("o", "Mine alone", at(5, 14), at(5, 15), { attendees: [] }, true),
      ev("b", "Block", at(5, 15), at(5, 16), { about: { app: "dev.mini.teamboard", task: "t1", title: "A task" } }, true),
      ev("d", "Away", at(6, 0), at(7, 0), { attendees: [] }), ev("f", "Far", at(5, 10) + 40 * 86_400_000, at(5, 11) + 40 * 86_400_000),
    ];
    expect(titles(readyChoices(events, now, mine))).toEqual(["Now 2024-02-05", "Mine alone 2024-02-05", "Weekly 2024-02-08"]);
    // Typed words look at everyone's, by title and by who is on it.
    expect(titles(readyChoices(events, now, mine, "theirs"))).toEqual(["Theirs 2024-02-05"]);
    expect(titles(readyChoices(events, now, mine, "asha week"))).toEqual(["Weekly 2024-02-08"]);
    expect(readyChoices(events, now, mine, "nothing like it")).toEqual([]);
  });
  it("keeps an Only me event apart from a shared one with the same id, and stops at the most", () => {
    expect(readyChoices([ev("a", "One", at(6, 9), at(6, 10)), ev("a", "Two", at(6, 9), at(6, 10), {}, true)], now, mine)).toHaveLength(2);
    expect(readyChoices(Array.from({ length: 50 }, (_, i) => ev(`e${i}`, `E${i}`, at(6, 9), at(6, 10))), now, mine)).toHaveLength(READY_MOST);
  });
  it("says when, in the person's own clock", () => {
    const [n, t, w] = readyChoices([ev("a", "A", at(5, 10), at(5, 11)), ev("b", "B", at(6, 9), at(6, 10)), ev("c", "C", at(8, 9), at(8, 10))], now, mine) as [Occurrence, Occurrence, Occurrence];
    expect(readyWhen(n, now, false)).toBe("On now, 10:00 – 11:00");
    expect(readyWhen(t, now, false)).toBe("Tomorrow, 09:00 – 10:00");
    expect(readyWhen(w, now, false)).toMatch(/Feb.*8.*09:00 – 10:00/);
  });
});
