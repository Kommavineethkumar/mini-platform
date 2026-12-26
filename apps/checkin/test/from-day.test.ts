// "Write a check-in" from the Dashboard: what counts as that ask, and which lines are finished today.
import { describe, expect, it, vi } from "vitest";
import type { Candidate } from "../src/core";
import { dayAsked, dayWords, finishedSince, sinceToday, withoutTaskTimes } from "../src/fromDay";
import { gather, type Client } from "../src/service";

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime(); // a Thursday
const NOW = at(24, 17), START = at(24, 0);

describe("the ask", () => {
  it("is today's date, asked a moment ago, and nothing else is", () => {
    expect(dayAsked({ fromDay: "2026-12-24", at: NOW }, NOW + 1000)).toBe(NOW);
    for (const bad of [null, "2026-12-24", [], {}, { fromDay: "2026-12-24" }, { fromDay: "2026-12-23", at: NOW }, { fromDay: "2026-12-24", at: String(NOW) }, { fromDay: "2026-12-24", at: NOW - 180_000 }, { fromDay: 20261224, at: NOW }]) expect(dayAsked(bad, NOW), JSON.stringify(bad)).toBeNull();
  });
  it("looks from the start of the day, or from a check-in posted today", () => {
    expect(sinceToday(null, NOW)).toBe(START);
    expect(sinceToday(at(22, 9), NOW)).toBe(START);
    expect(sinceToday(at(24, 12), NOW)).toBe(at(24, 12));
    expect(sinceToday(NOW + 9, NOW)).toBe(START);
  });
});

describe("the lines", () => {
  const c = (o: Partial<Candidate>): Candidate => ({ key: "k", source: "notes", bucket: "done", title: "T", ...o });
  it("what is finished is picked; what is open, or a run that does not say when it ended, is not", () => {
    expect(finishedSince(c({}))).toBe(true);
    expect(finishedSince(c({ source: "board" }))).toBe(true);
    expect(finishedSince(c({ bucket: "today" }))).toBe(false);
    expect([finishedSince(c({ source: "agent", at: NOW })), finishedSince(c({ source: "agent" }))]).toEqual([true, false]);
  });
  it("time set aside for a Board task is no meeting", () => {
    const met = c({ source: "schedule", title: "Met: Draft the talk" }), review = c({ source: "schedule", title: "Met: Design review" }), next = c({ source: "schedule", bucket: "today", title: "Draft the talk tomorrow at 11:00" });
    expect(withoutTaskTimes([met, review, next], [{ title: "Draft  the talk" }, {}])).toEqual([review, next]);
  });
  it("says what is picked, and that a draft stays", () => {
    expect(dayWords(true, false)).toBe("What you finished today is picked. Nothing is shared until you post it.");
    expect(dayWords(false, true)).toBe("Nothing finished today was found, so nothing is picked. Your draft below stays, and what you pick is added to it.");
  });
  it("the day looks from this morning, also when the last check-in is older, and no older finished work comes in", async () => {
    const task = (id: string, title: string, updatedAt: number) => ({ id, title, columnId: "done", column: "Done", updatedAt });
    const invoke = vi.fn(async (action: string) => {
      if (action !== "teamboard.tasks.list.v1") throw new Error("not here");
      return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [task("1", "Fix the link", NOW), task("2", "Yesterday's work", at(23, 15))] };
    });
    const get = async () => [{ id: "u", health: "on_track", body: "", createdAt: at(22, 9), author: { name: "You" } }];
    const client = { invoke, get } as unknown as Client;
    expect((await gather(client, { workspace: "local:x" }, NOW, true)).items.map((i) => i.title)).toEqual(["Fix the link"]);
    expect((await gather(client, { workspace: "local:x" }, NOW)).items.map((i) => i.title)).toEqual(["Yesterday's work", "Fix the link"]);
  });
});
