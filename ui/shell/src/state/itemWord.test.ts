import { describe, expect, it } from "vitest";
import { JOIN_MS, LEAVE_MS, QUIET_MS, changedSays, hearItem, type AtBook } from "./itemWordLogic";

const priya = { id: "p", name: "Priya" }, leo = { id: "l", name: "Leo" }, mia = { id: "m", name: "Mia" }, sam = { id: "s", name: "Sam" };
/** Looks one after the other, by time; what each said. */
function run(...looks: [now: number, here: { id: string; name: string }[], opts?: Parameters<typeof hearItem>[3]][]) {
  let book: AtBook = new Map();
  const said: string[] = [], next: (number | null)[] = [];
  for (const [now, here, o] of looks) { const h = hearItem(book, here, now, o); book = h.book; said.push(h.say); next.push(h.next); }
  return { said, next, book };
}

describe("who is at the item in front, said", () => {
  it("says who came once they stay, and who has gone once they stay away", () => {
    const r = run([0, []], [100, [priya]], [100 + JOIN_MS, [priya]], [9000, [priya]], [20_000, []], [20_000 + LEAVE_MS, []]);
    expect(r.said).toEqual(["", "", "Priya has this open.", "", "", "Priya no longer has this open."]);
    expect(r.next).toEqual([null, 100 + JOIN_MS, null, null, 20_000 + LEAVE_MS, 20_000 + LEAVE_MS + QUIET_MS]);
  });
  it("is one sentence for several, with a number past three", () => {
    expect(run([0, [priya, leo]], [JOIN_MS, [priya, leo]]).said[1]).toBe("Priya and Leo have this open.");
    const all = [priya, leo, mia, sam];
    expect(run([0, all], [JOIN_MS, all], [5000, []], [5000 + LEAVE_MS, []]).said).toEqual(["", "Priya, Leo, Mia and 1 other have this open.", "", "Priya, Leo, Mia and 1 other no longer have this open."]);
  });
  it("says nothing of who only passes by, or is away for a moment", () => {
    expect(run([0, [priya]], [JOIN_MS - 1, []], [60_000, []]).said).toEqual(["", "", ""]);
    expect(run([0, [priya]], [JOIN_MS, [priya]], [10_000, []], [10_000 + LEAVE_MS - 1, [priya]], [60_000, [priya]]).said).toEqual(["", "Priya has this open.", "", "", ""]);
  });
  it("does not repeat somebody who comes and goes, and does after a longer while", () => {
    const left = 20_000 + LEAVE_MS;
    const start: Parameters<typeof run> = [[0, [priya]], [JOIN_MS, [priya]], [20_000, []], [left, []]];
    expect(run(...start, [left + 5000, [priya]], [left + 9000, [priya]], [left + 20_000, []], [left + 40_000, []]).said.slice(4)).toEqual(["", "", "", ""]);
    expect(run(...start, [left + QUIET_MS, []], [left + QUIET_MS + 1, [priya]], [left + QUIET_MS + 1 + JOIN_MS, [priya]]).said.at(-1)).toBe("Priya has this open.");
    expect(run(...start, [left + QUIET_MS, []]).book.size).toBe(0);
  });
  it("leaves those out that something else speaks for, when they come and when they go", () => {
    const o = { quiet: ["p"] };
    expect(run([0, [priya, leo], o], [JOIN_MS, [priya, leo], o], [9000, []], [9000 + LEAVE_MS, []]).said).toEqual(["", "Leo has this open.", "", "Leo no longer has this open."]);
  });
  it("holds its tongue while others may hear, then says what still holds", () => {
    const hold = { hold: true };
    const r = run([0, [priya, leo], hold], [60_000, [priya, leo], hold], [61_000, [priya], hold], [62_000, [priya]]);
    expect(r.said).toEqual(["", "", "", "Priya has this open."]);
    expect(r.next.slice(0, 3)).toEqual([null, null, null]);
  });
  it("says a change in the app's words, or that there was one", () => {
    expect(changedSays({ by: priya, did: [] })).toBe("Priya changed this.");
    expect(changedSays({ by: priya, did: ["renamed it", "added a card"] })).toBe("Priya added a card.");
  });
});
