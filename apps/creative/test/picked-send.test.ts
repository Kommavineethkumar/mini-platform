// Send to, for several cards selected in a session (PickedBar.tsx): a list for any app, and the notes or slides Canvas makes of them.
import { describe, expect, it } from "vitest";
import { pickedToCanvas } from "../src/handoff";
import { boardOf, voteId, type Card, type Entry, type Item } from "../src/model";
import { pickedShare } from "../src/nextJobs";

const by = { id: "u1", name: "Rico" }, amy = { id: "u2", name: "Amy" };
const card = (id: string, lane: string, text: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at: Number(id.slice(1)), ...o } });
const vote = (c: string): Entry<Item> => ({ id: voteId(c, amy.id), value: { t: "vote", card: c, by: amy, at: 99 } });
const S = { session: "s1", title: "Mum's 60th", kind: "brainstorm" as const };
const board = boardOf([card("c1", "ideas", "Boat trip\nif it is dry"), card("c2", "ideas", "Photo book", { label: "action" }), card("c3", "decided", "Garden, 2 pm"), card("c4", "shortlist", "Karaoke"), vote("c2")], "brainstorm", "u1");

describe("the selected cards as a list", () => {
  it("is a line a card in the board's order, with its label, and nobody's name or votes", () => {
    expect(pickedShare(S, board, new Set(["c2", "c1"]))).toEqual({ intent: "share.text", data: {
      title: "Mum's 60th · Ideas", text: expect.stringMatching(/^- (Boat trip if it is dry\n- Action: Photo book|Action: Photo book\n- Boat trip if it is dry)\n$/), back: { view: "main", params: { session: "s1" } } } });
    expect(JSON.stringify(pickedShare(S, board, new Set(["c1", "c2", "c3"])))).not.toMatch(/Rico|Amy|vote/);
  });
  it("has the lanes as headings when they are from several, and is nothing for none", () => {
    expect(pickedShare(S, board, new Set(["c3", "c1"]))?.data).toMatchObject({ title: "Mum's 60th", text: "## Ideas\n\n- Boat trip if it is dry\n\n## Decided\n\n- Garden, 2 pm\n" });
    expect(pickedShare(S, board, new Set(["gone"]))).toBeNull();
  });
});

describe("the selected cards for Canvas", () => {
  it("are only those, by lane, and say when they are to be slides", () => {
    const ids = new Set(["c1", "c3"]), notes = pickedToCanvas(S, board, ids, false, "abcdefgh1234", 5).handoff, slides = pickedToCanvas(S, board, ids, false, "abcdefgh1234", 5, true, () => "x").handoff;
    expect(notes).toMatchObject({ from: "creative", title: "Mum's 60th", about: "Brainstorm · 2 cards", groups: [{ title: "Ideas", items: ["Boat trip\nif it is dry"] }, { title: "Decided", items: ["Garden, 2 pm"] }], back: S });
    expect(notes).not.toHaveProperty("slides");
    expect(slides.slides).toBe(true);
    expect(slides).not.toHaveProperty("cards");
  });
  it("say no votes while they are hidden", () => {
    expect(JSON.stringify(pickedToCanvas(S, board, new Set(["c2"]), true, "abcdefgh1234", 5))).not.toMatch(/1 vote/);
    expect(JSON.stringify(pickedToCanvas(S, board, new Set(["c2"]), false, "abcdefgh1234", 5))).toMatch(/1 vote/);
  });
});
