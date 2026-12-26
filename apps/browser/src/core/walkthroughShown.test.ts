import { describe, expect, it } from "vitest";
import { teamGroupProblem } from "./teamGroups";
import { shownOffers, shownWith, type WalkShown } from "./walkthroughShown";

const step = (seq: number, url: string, highlight?: string) => ({ seq, url, title: `Step ${seq}`, at: seq, ...(highlight ? { highlight } : {}) });
const walk = (...steps: ReturnType<typeof step>[]) => steps.reduce<WalkShown | null>((was, s) => shownWith(was, "walkthrough-1", "Harbour tour", s), null) as WalkShown;

describe("the pages shown in a walkthrough", () => {
  it("keeps each page once, in the order they came, with the words shown last on it", () => {
    const shown = walk(step(1, "https://a.example/", "first words"), step(2, "https://b.example/"), step(3, "https://a.example/#part", "second words"), step(4, "https://a.example/"));
    expect(shown.steps.map((s) => [s.seq, s.highlight])).toEqual([[4, "second words"], [2, undefined]]);
    expect(shownOffers(shown).offers.map((o) => o.quote)).toEqual(["second words", undefined]);
  });
  it("starts over with another walkthrough", () => {
    const next = shownWith(walk(step(1, "https://a.example/")), "walkthrough-2", "Next", step(1, "https://b.example/"));
    expect(next).toMatchObject({ room: "walkthrough-2", title: "Next", steps: [{ url: "https://b.example/" }] });
  });
  it("offers only what a teammate can be sent to, as the team’s list has it, and counts the rest", () => {
    const { offers, left } = shownOffers(walk(step(1, "http://localhost:3000/"), step(2, "https://me:pw@b.example/?access_token=abc&id=7", "two\n lines"), step(3, "http://192.168.1.20/")));
    expect(left).toBe(1);
    expect(offers).toMatchObject([{ url: "https://b.example/?id=7", quote: "two lines" }, { nearby: true }]);
  });
  it("is believed in the room only with words on one line", () => {
    const page = { v: 1, url: "https://a.example/", title: "A", at: 1, by: { id: "u", name: "U" } };
    expect(teamGroupProblem("t:w_123:t_123", { ...page, quote: "the words" })).toBeNull();
    for (const quote of ["", "two\nlines", "x".repeat(601), 7]) expect(teamGroupProblem("t:w_123:t_123", { ...page, quote })).not.toBeNull();
  });
});
