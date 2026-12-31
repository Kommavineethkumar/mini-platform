// A card you wrote that somebody else deleted (mineGone.ts): which ones count, the words, and what goes back.
import { describe, expect, it } from "vitest";
import { goneOf, goneText, putBackGone } from "../src/mineGone";
import type { Entry, Item } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

const me = { id: "me", name: "Rico" }, asha = { id: "asha", name: "Asha" };
const card = (id: string, by = me): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by, at: 1 } });
const vote: Entry<Item> = { id: "v:a:asha", value: { t: "vote", card: "a", by: asha, at: 2 } };
const link: Entry<Item> = { id: "ln:a:b", value: { t: "link", from: "a", to: "b", by: asha, at: 2 } };

describe("a card of yours that somebody deleted", () => {
  const before = [card("a"), card("b", asha), card("c"), vote, link];
  it("counts only what you wrote, with what hung on it", () => {
    const mine = (_id: string, c: Item & { t: "card" }) => c.by?.id === "me";
    expect(goneOf(before, ["a", "b", "v:a:asha", "ln:a:b"], mine).map((g) => g.map((e) => e.id))).toEqual([["a", "v:a:asha", "ln:a:b"]]);
    expect(goneOf(before, ["v:a:asha"], mine)).toEqual([]);
  });
  it("says who, or nobody where the session does not say", () => {
    expect(goneText(["Paper boxes"], "Asha")).toBe("Asha deleted your card “Paper boxes”.");
    expect(goneText(["Paper boxes"], "")).toBe("Your card “Paper boxes” was deleted.");
    expect(goneText(["a", "b", "c"], "Asha")).toBe("Asha deleted 3 of your cards.");
  });
  it("puts back what is missing, and leaves a card that is back already as it is", async () => {
    const room = sharedRoom([card("b", asha), card("c")]);
    expect(await putBackGone(room.as(me) as never, [[card("a"), vote, link], [card("c")]])).toBe(true);
    expect(room.ids().sort()).toEqual(["a", "b", "c", "ln:a:b", "v:a:asha"]);
    expect(await putBackGone(room.as(me) as never, [[card("a"), vote]])).toBe(false);
  });
});
