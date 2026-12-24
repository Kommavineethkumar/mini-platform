// The second search for a word that was meant, and the search for what a sentence is about.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo } from "@mini/types";
import { exactFirst } from "./calmRows";
import type { CrossResult } from "./crossSearch";
import { correctionFor, searchFound, slipReader } from "./foundSlips";
import type { PaletteItem } from "./rank";

const items: PaletteItem[] = [{ id: "app:s", kind: "app", title: "Schedule", keywords: ["calendar"] }, { id: "app:n", kind: "app", title: "Notes" }];
const ACTIONS = [{ id: "notes.search.v1", appId: "dev.mini.notes", appName: "Notes", title: "Search", sideEffect: "none", input: {} }] as unknown as ActionInfo[];
type Note = { id: string; title: string; text?: string };
/** Notes as the app searches them: every word somewhere in the note. */
const host = (notes: Note[]) => {
  const asked: string[] = [];
  const invoke = vi.fn(async (r: { input?: unknown }) => {
    const q = (r.input as { query: string }).query;
    asked.push(q);
    return { status: "ok", invocation: "i", output: { notes: notes.filter((n) => q.toLowerCase().split(" ").every((w) => `${n.title} ${n.text ?? ""}`.toLowerCase().includes(w))) } } as never;
  });
  const find = (q: string, lead?: string, titles: string[] = [], on: (r: CrossResult) => void = () => {}) => searchFound(q, ACTIONS, invoke, undefined, undefined, on, undefined, { lead, meant: slipReader(items, titles) });
  return { asked, find };
};
const got = (r: CrossResult) => r.hits.map((h) => (h.close ? `${h.title} (${h.close})` : h.title));

describe("correctionFor", () => {
  const known = new Map([["calendar", 1], ["settings", 3]]);
  it("changes only the word that nothing here is called", () => {
    expect(correctionFor("calender", known)).toBe("calendar");
    expect(correctionFor("setings calen", known)).toBe("settings calen");
    expect(correctionFor("calendar", known)).toBeNull();
    expect(correctionFor("zebra", known)).toBeNull();
  });
});

describe("a slip in a thing an app searches for itself", () => {
  it("is looked for once more by the word that was meant, and marked", async () => {
    const h = host([{ id: "1", title: "Calendar" }]);
    expect(got(await h.find("calender"))).toEqual(["Calendar (calendar)"]);
    expect(h.asked).toEqual(["calender", "calendar"]);
  });
  it("knows the words of things opened lately", async () => {
    const h = host([{ id: "1", title: "Budget 2027" }]);
    expect(got(await h.find("budgte"))).toEqual([]);
    expect(got(await h.find("budgte", undefined, ["Budget 2027"]))).toEqual(["Budget 2027 (budget)"]);
  });
  it("is not looked into when a thing is called what was typed, or the word is right", async () => {
    const h = host([{ id: "1", title: "Calender of the old lamp" }, { id: "2", title: "Calendar" }]);
    expect(got(await h.find("calender"))).toEqual(["Calender of the old lamp"]);
    expect(got(await h.find("calendar"))).toEqual(["Calendar"]);
    expect(h.asked).toEqual(["calender", "calendar"]);
  });
  it("stands beside a thing that only mentions it, and only by its name", async () => {
    const h = host([{ id: "1", title: "Lunch", text: "ask for the calender" }, { id: "2", title: "Calendar" }, { id: "3", title: "Walk", text: "calendar" }]);
    const r = await h.find("calender");
    expect(got(r)).toEqual(["Lunch", "Calendar (calendar)"]);
    expect(exactFirst(r.hits, "calender")).toHaveLength(2);
  });
});

describe("a sentence about a thing", () => {
  it("is searched as typed and for what it is about, kept apart", async () => {
    const h = host([{ id: "1", title: "Budget" }, { id: "2", title: "Open budget" }]), seen: number[] = [];
    const r = await h.find("open budget", "budget", [], (x) => seen.push(x.led?.length ?? 0));
    expect([got(r), r.led?.map((x) => x.title)]).toEqual([["Open budget"], ["Open budget", "Budget"]].map((l, i) => (i ? expect.arrayContaining(l) : l)));
  });
  it("has a slip read in it once", async () => {
    const h = host([{ id: "1", title: "Calendar" }]);
    const r = await h.find("open calender", "calender");
    expect([r.hits, r.led?.map((x) => x.close)]).toEqual([[], ["calendar"]]);
    expect(h.asked.sort()).toEqual(["calendar", "calender", "open calender"]);
  });
});
