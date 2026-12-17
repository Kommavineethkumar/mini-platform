// Card reactions (Labs): the model reads one reaction per person, card and kind, says who reacted in words, keeps a
// card's list when nothing on it changed, and the marks are the live session's own five.
import { LIVE_REACTION_MARKS } from "@mini/kit";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { itemProblem, REACTION_NAME, REACTIONS, reactId, reactionLabel, reactionsOf, removalOf, type Entry, type Item } from "../src/model";
import { REACTIONS_SETTING, reactionsLab, reactWho } from "../src/reactions";

const me = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const ben = { id: "ben", name: "Ben" };
const card = (id: string): Entry<Item> => ({ id, value: { t: "card", text: id, lane: "ideas", by: me, at: 1 } });
const react = (c: string, kind: (typeof REACTIONS)[number], by: { id: string; name: string }, at = 1, id = reactId(c, by.id, kind)): Entry<Item> =>
  ({ id, value: { t: "react", card: c, kind, by, at } });

describe("card reactions, the switch", () => {
  it("is Creative's own setting, off by default", () => {
    const s = manifest.settings.find((x) => x.key === REACTIONS_SETTING);
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Card reactions" });
    expect(reactionsLab({})).toBe(false);
    expect(reactionsLab({ labsReactions: "yes" })).toBe(false);
    expect(reactionsLab({ labsReactions: true })).toBe(true);
  });

  it("uses the same five marks, by the same names, as a live session's reactions", () => {
    expect([...REACTIONS]).toEqual(Object.keys(LIVE_REACTION_MARKS));
    for (const k of REACTIONS) expect(REACTION_NAME[k]).toBe(LIVE_REACTION_MARKS[k].label);
  });
});

describe("reading reactions", () => {
  it("counts each person once per kind, in the order of the marks, oldest person first", () => {
    const got = reactionsOf([
      card("c1"), react("c1", "love", ben, 5), react("c1", "agree", asha, 3), react("c1", "love", me, 4),
      react("c1", "love", ben, 6, "other-id"),
    ], me.id);
    const list = got.get("c1") ?? [];
    expect(list.map((r) => [r.kind, r.count, r.mine])).toEqual([["agree", 1, false], ["love", 2, true]]);
    expect(list[1]?.people.map((p) => p.name)).toEqual(["Rico", "Ben"]);
  });

  it("keeps a card's list when nothing on it changed, so its view can skip a render", () => {
    const first = reactionsOf([card("c1"), card("c2"), react("c1", "agree", asha), react("c2", "laugh", ben)], me.id);
    const next = reactionsOf([card("c1"), card("c2"), react("c1", "agree", asha), react("c2", "laugh", ben), react("c2", "laugh", me, 2)], me.id, first);
    expect(next.get("c1")).toBe(first.get("c1"));
    expect(next.get("c2")).not.toBe(first.get("c2"));
  });

  it("says who reacted, with you last, and what pressing does", () => {
    const [agree] = reactionsOf([react("c1", "agree", asha, 1), react("c1", "agree", me, 2), react("c1", "agree", ben, 3)], me.id).get("c1") ?? [];
    if (!agree) throw new Error("no reaction");
    expect(reactionLabel(agree, me.id)).toBe("Agree: 3, from Asha, Ben and you. Press to take yours back.");
    expect(reactWho(agree, me.id)).toBe("Agree: Asha, Ben and you");
    const [only] = reactionsOf([react("c1", "unsure", asha)], me.id).get("c1") ?? [];
    if (!only) throw new Error("no reaction");
    expect(reactionLabel(only, me.id)).toBe("Not sure: 1, from Asha. Press to add yours.");
    expect(reactionLabel(agree, me.id, true)).toContain("hidden until the votes are shown");
  });

  it("takes only known reactions on a card, and a card's delete takes its reactions too", () => {
    expect(itemProblem({ t: "react", card: "c1", kind: "love", by: me, at: 1 })).toBeNull();
    expect(itemProblem({ t: "react", card: "c1", kind: "rocket", by: me, at: 1 })).toBe("Choose one of the reactions for a card.");
    const list = [card("c1"), react("c1", "love", asha), react("c2", "love", asha)];
    expect(removalOf(list, "c1").map((o) => o.id)).toEqual(["c1", reactId("c1", "asha", "love")]);
    expect(removalOf(new Set(list), "c1").map((o) => o.id)).toEqual(["c1", reactId("c1", "asha", "love")]);
  });
});
