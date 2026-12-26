// A card's details (src/cardDetails.ts, src/detailItems.ts): what the room takes, what they read as, and where they go with their card.
import { describe, expect, it } from "vitest";
import { copiedDetails, copiedText, coverId, detailLines, detailsOf, detailText, newSteps, notesId, pastedSteps, posAt, progressText, saysMore, stepId, type DetailItem } from "../src/cardDetailRules";
import { copiesOf } from "../src/copyCards";
import { cardPrefill } from "../src/handoff";
import { shelfOf, shelfProblem } from "../src/history";
import { boardOf, findCards, itemProblem, NO_FIND, removalOf, validItem, type Card, type Entry, type Item } from "../src/model";
import { cardTaskWords } from "../src/cardTasks";
import { cardShare } from "../src/nextJobs";
import { recapText } from "../src/recapOrder";

const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" };
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: ANA, at: 10, ...o } });
const notes = (c: string, text: string): Entry<Item> => ({ id: notesId(c), value: { t: "detail", part: "notes", card: c, text, by: BEN, at: 20 } });
const cover = (c: string): Entry<Item> => ({ id: coverId(c), value: { t: "detail", part: "cover", card: c, cover: "teal", at: 20 } });
const step = (c: string, key: string, text: string, pos: number, done = false): Entry<Item> => ({ id: stepId(c, key), value: { t: "detail", part: "step", card: c, text, done, pos, by: ANA, at: 20 } });
const all = [card("a"), card("b"), notes("a", "First line\n\n- Second: https://example.com/x"), cover("a"), step("a", "second1", "Then this", 2), step("a", "first01", "Do this", 1, true), notes("gone", "Left over")];

describe("what the room takes", () => {
  it("takes each part in its own place, with or without a name", () => {
    for (const e of all.slice(2)) expect(validItem(e.id, e.value)).toBeNull();
    expect(validItem(notesId("a"), { t: "detail", part: "notes", card: "a", text: "", by: null, at: 1 })).toBeNull();
  });
  it("refuses a part anywhere else, anything riding along, and what it cannot read", () => {
    const n = notes("a", "x").value as DetailItem, s = step("a", "first01", "x", 1).value as DetailItem;
    for (const [id, v] of [[notesId("b"), n], ["a", n], [coverId("a"), n], ["cd:s:!:a", s], [stepId("b", "first01"), s], [notesId("a"), card("a").value], [notesId("a"), { ...n, more: 1 }], [notesId("a"), { ...n, text: "x".repeat(8001) }],
      [stepId("a", "first01"), { ...s, text: " " }], [stepId("a", "first01"), { ...s, pos: Number.NaN }], [stepId("a", "first01"), { ...s, by: "Ana" }], [coverId("a"), { t: "detail", part: "cover", card: "a", cover: "url(x)", at: 1 }], [notesId("a"), { ...n, part: "constructor" }]] as const) expect(validItem(id, v), id).not.toBeNull();
  });
  it("leaves the card as an older copy of Creative reads it", () => {
    expect(all[0]?.value).toEqual({ t: "card", text: "Card a", lane: "ideas", by: ANA, at: 10 });
    expect(boardOf(all, "brainstorm", "u_ana").cards).toBe(2);
  });
});

describe("what they read as", () => {
  const d = detailsOf(all).get("a");
  it("puts the steps in their order and leaves out details whose card is gone", () => {
    expect(d?.steps.map((s) => [s.text, s.done, s.by])).toEqual([["Do this", true, "Ana"], ["Then this", false, undefined]]);
    expect([d?.cover, d?.notesBy, d && progressText(d), saysMore(d)]).toEqual(["teal", "Ben", "1 of 2 done", true]);
    expect([...detailsOf(all).keys()]).toEqual(["a"]);
    expect(saysMore(detailsOf([card("a"), cover("a")]).get("a"))).toBe(false);
  });
  it("hands back what did not change, so a vote redraws none of it", () => {
    const one = detailsOf(all);
    expect(detailsOf([...all, { id: "v:a:u_ben", value: { t: "vote", card: "a", by: BEN, at: 30 } }], one)).toBe(one);
    const two = detailsOf([...all, notes("b", "New")], one);
    expect(two).not.toBe(one);
    expect(two.get("a")).toBe(one.get("a"));
  });
  it("says them in lines and as words", () => {
    expect(detailLines(d)).toEqual(["First line", "Second: https://example.com/x", "[x] Do this", "[ ] Then this"]);
    expect(detailText(d)).toBe("First line\n\n- Second: https://example.com/x\n\n- [x] Do this\n- [ ] Then this");
    expect(copiedText("Card b", undefined)).toBe("Card b");
  });
});

describe("the checklist", () => {
  const steps = detailsOf([card("a"), ...["one", "two", "three"].map((t, i) => step("a", `step00${i}`, t, i + 1))]).get("a")?.steps ?? [];
  it("moves a step by writing it alone", () => {
    expect(posAt(steps, steps[2]?.id ?? "", 0)).toBe(0);
    expect(posAt(steps, steps[0]?.id ?? "", 1)).toBe(2.5);
    expect(posAt(steps, steps[0]?.id ?? "", 2)).toBe(4);
    expect(posAt(steps, steps[1]?.id ?? "", 1)).toBeNull();
  });
  it("adds after the last one, up to forty, and reads a pasted list without its marks", () => {
    const made = newSteps("a", [" four ", "", "five"], steps, BEN, 9);
    expect(made.map((m) => [(m.value as { text: string }).text, (m.value as { pos: number }).pos])).toEqual([["four", 4], ["five", 5]]);
    for (const m of made) expect(validItem(m.id, m.value)).toBeNull();
    expect(newSteps("a", Array.from({ length: 50 }, () => "x"), steps, null, 9)).toHaveLength(37);
    expect(pastedSteps("- [ ] Pots\n2. Bowls\n\n• [x] Spoons\n3 rooms")).toEqual(["Pots", "Bowls", "Spoons", "3 rooms"]);
  });
});

describe("where they go with their card", () => {
  it("is deleted and put back with it, by everyone's Undo too", () => {
    expect(removalOf(all, "a").map((o) => o.id).sort()).toEqual(["a", coverId("a"), notesId("a"), stepId("a", "first01"), stepId("a", "second1")].sort());
    const [shelf] = shelfOf(all.filter((e) => e.id !== "b").map((e) => ({ id: e.id, before: e.value })), BEN, 40);
    expect(shelf?.items).toHaveLength(5);
    expect(shelfProblem(shelf)).toBeNull();
  });
  it("fits on the shelf of removed cards when it is as full as a person can make it", () => {
    const full = [card("a", { text: "x".repeat(500) }), notes("a", "n".repeat(4000)), cover("a"), ...Array.from({ length: 40 }, (_, i) => step("a", `step0000${i}`, "s".repeat(160), i))];
    expect(shelfOf(full.map((e) => ({ id: e.id, before: e.value })), BEN, 40)[0]?.items).toHaveLength(43);
  });
  it("is copied to another session, saying what and not who", () => {
    const view = boardOf(all, "brainstorm", "u_ana").lanes[0]?.cards[0];
    const [made] = copiesOf(view ? [view] : [], "meeting", BEN, 50, () => "copy", detailsOf(all));
    expect(made?.more?.map((m) => (m.value as { part: string }).part)).toEqual(["notes", "cover", "step", "step"]);
    for (const m of made?.more ?? []) { expect(validItem(m.id, m.value)).toBeNull(); expect("by" in m.value).toBe(false); }
    expect(copiedDetails(undefined, "x", 1)).toEqual([]);
  });
  it("is found, told in the recap, and goes along to a task, an app and Builder", () => {
    const board = boardOf(all, "brainstorm", "u_ana"), details = detailsOf(all), more = detailText(details.get("a")), view = board.lanes[0]?.cards[0];
    if (!view) throw new Error("no card");
    expect([...(findCards(board, { ...NO_FIND, words: "second then" }, undefined, (id) => `${details.get(id)?.notes} ${detailLines(details.get(id)).join(" ")}`) ?? [])]).toEqual(["a"]);
    expect(recapText("Plan", "brainstorm", board, "Today", { details: (c) => detailLines(details.get(c)) })).toContain("- Card a\n  - First line\n  - Second: https://example.com/x\n  - [x] Do this\n  - [ ] Then this\n- Card b");
    expect(cardTaskWords("Card a", "Plan", more).notes).toContain("- [x] Do this");
    expect(cardShare({ session: "s", title: "Plan", kind: "brainstorm" }, "Ideas", view, more)?.data).toMatchObject({ text: `Card a\n\n${more}\n` });
    expect(cardPrefill({ session: "s", title: "Plan", kind: "brainstorm" }, view, more)).toContain("- [ ] Then this");
    expect(itemProblem(view.card)).toBeNull();
  });
});
