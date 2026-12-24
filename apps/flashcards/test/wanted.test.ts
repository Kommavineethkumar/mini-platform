import { describe, expect, it } from "vitest";
import { leftProblem } from "../src/checks";
import { TEXT_MAX } from "../src/decks";
import { indexProblem } from "../src/team";
import { sameFront, wantedEntry, wantedOf, wantedProblem } from "../src/wanted";

const ask = (front: string, from = "asha", who = "Asha") => ({ front, from, who });

describe("a card without an answer", () => {
  it("is a front with the name of who asks, and nothing else is taken for one", () => {
    expect(wantedProblem(wantedEntry("card00"), ask("spoon"))).toBeNull(); expect(leftProblem("n:card00", ask("spoon"))).toBeNull(); expect(leftProblem("n:card00", { text: "A rhyme.", who: "Asha" })).not.toBeNull();
    for (const [id, v] of [["n:No!", ask("spoon")], ["q:card00", ask("spoon")], ["n:card00", null], ["n:card00", ask("")], ["n:card00", ask(" spoon ")], ["n:card00", ask("x".repeat(TEXT_MAX + 1))], ["n:card00", ask("spoon", "")], ["n:card00", ask("spoon", "asha", "")]] as const) expect(wantedProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
  });
  it("comes before the person's own, the oldest first, and is none once the deck has it", () => {
    const entries = [ask("fork", "me", "Ben"), ask("spoon"), ask("Knife", "cy", "Cy"), ask("cup")].map((value, i) => ({ id: `n:card0${i}`, seq: 9 - i, value })), all = [...entries, { id: "w:card00:u1", seq: 20, value: { text: "A rhyme.", who: "Asha" } }];
    expect(wantedOf(all, "me", []).map((w) => w.front)).toEqual(["cup", "Knife", "spoon", "fork"]);
    expect(wantedOf(all, "me", ["knife", "cup"]).map((w) => w.front)).toEqual(["spoon", "fork"]);
    expect(sameFront(" Knife", "knife")).toBe(true);
  });
  it("is counted on the list of decks only while there is one", () => {
    const head = { name: "Kitchen", from: "u1", who: "Asha" };
    expect(indexProblem("n:asha00000001", { ...head, open: 2 })).toBeNull();
    for (const open of [0, -1, 1.5, "2", undefined]) expect(indexProblem("n:asha00000001", { ...head, open })).not.toBeNull();
  });
});
