// Agree together (Labs): the card on the table, who agrees to it, the button's segments, the words, and the summary.
import { describe, expect, it } from "vitest";
import { agreeId, agreeLab, agreementOf, agreeProblem, agreeText, CALL_ID, decidedLane, everyoneAgrees, sealedId, sealedSummary, sealSaid, sealText, segmentsOf, type Sealed } from "../src/agree";
import { itemProblem, LANES, validEntry, type Card, type Entry, type Item } from "../src/model";
import { takenUp } from "../src/sessionInStep";

const ana = { id: "ana", name: "Ana" }, ben = { id: "ben", name: "Ben" }, cy = { id: "cy", name: "Cy" }, dee = { id: "dee", name: "Dee" };
const card = (id: string, text: string, at = 1): Entry<Item> => ({ id, value: { t: "card", text, lane: "ideas", by: ana, at } });
const call = (c: string, at = 10): Entry<Item> => ({ id: CALL_ID, value: { t: "call", card: c, by: ana, at } });
const agree = (c: string, who: { id: string; name: string }, at: number): Entry<Item> => ({ id: agreeId(c, who.id), value: { t: "agree", card: c, by: who, at } });
const sealed = (c: string, with_: { id: string; name: string }[], at = 20): Entry<Item> => ({ id: sealedId(c), value: { t: "sealed", card: c, with: with_, by: ana, at } });

describe("agree together", () => {
  it("is on only when the setting is exactly true", () => {
    expect(agreeLab({ labsAgree: true })).toBe(true);
    expect(agreeLab({ labsAgree: "true" })).toBe(false);
    expect(agreeLab(null)).toBe(false);
  });

  it("reads the card on the table and who agrees, first to agree first", () => {
    const a = agreementOf([card("c1", "Lunch"), card("c2", "Demo"), call("c2"), agree("c2", ben, 30), agree("c2", cy, 12), agree("c1", dee, 5)]);
    expect(a.call?.id).toBe("c2");
    expect(a.call?.card.text).toBe("Demo");
    expect(a.agreed).toEqual([cy, ben]);
  });

  it("starts with nobody when a card is put on the table again, whatever was left from the last time and whatever the clocks say", () => {
    const at = <T extends Entry<Item>>(e: T, taken: number, more = {}): Entry<Item> => ({ ...e, at: taken, ...more });
    const again = [at(card("c1", "Lunch"), 1), at(call("c1", 900), 500), at(agree("c1", ben, 20), 400), at(agree("c1", cy, 30), 600)];
    // Cy's computer is far behind, and still agreed after the card came back.
    expect(agreementOf(again).agreed).toEqual([cy]);
    // One that is still on its way counts for its own person.
    expect(agreementOf([...again, at(agree("c1", dee, 40), 100, { pending: true })]).agreed).toEqual([cy, dee]);
  });

  it("has nothing on the table once its card is gone or decided, and forgets decisions on deleted cards", () => {
    expect(agreementOf([card("c1", "Lunch"), call("c2")]).call).toBeNull();
    const a = agreementOf([card("c1", "Lunch"), call("c1"), sealed("c1", [ben]), sealed("gone", [ben])]);
    expect(a.call).toBeNull();
    expect([...a.sealed.keys()]).toEqual(["c1"]);
  });

  it("cuts the button into one segment per person, those who agree first, and groups past the limit", () => {
    expect(segmentsOf([ana, ben, cy], [cy])).toEqual([{ people: [cy], agreed: 1 }, { people: [ana], agreed: 0 }, { people: [ben], agreed: 0 }]);
    // Someone who agreed and left still has a segment.
    expect(segmentsOf([ana], [dee]).map((s) => s.people[0]?.id)).toEqual(["dee", "ana"]);
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    const segs = segmentsOf(many, many.slice(0, 3), 12);
    expect(segs).toHaveLength(10);
    expect(segs[0]).toEqual({ people: many.slice(0, 3), agreed: 3 });
    expect(segmentsOf([], [])).toEqual([]);
  });

  it("says how near the room is", () => {
    expect(agreeText([ana, ben], [])).toBe("Nobody has agreed yet");
    expect(agreeText([ana, ben, cy], [ben])).toBe("1 of 3 here agree");
    expect(agreeText([ana, ben], [ben, dee])).toBe("1 of 2 here agree, and 1 who left");
    expect(agreeText([ana, ben], [ana, ben])).toBe("All 2 here agree");
    expect(agreeText([ana], [ana])).toBe("Everyone here agrees");
    expect(everyoneAgrees([], [ana])).toBe(false);
  });

  it("names who agreed on a decided card, and what the status line says", () => {
    expect(sealText([])).toBe("Decided");
    expect(sealText([ana])).toBe("Agreed by Ana");
    expect(sealText([ana, ben, cy])).toBe("Agreed by Ana, Ben and Cy");
    expect(sealText([ana, ben, cy, dee])).toBe("Agreed by Ana, Ben and 2 more");
    expect(sealSaid("Weekly demo", [ana, ben], "Decided")).toBe("Decided and moved to Decided: Weekly demo. 2 people agreed.");
    expect(sealSaid("Weekly demo", [ana], null)).toBe("Decided: Weekly demo. 1 person agreed.");
  });

  it("finds the Decided lane only where the kind of session has one", () => {
    expect(decidedLane(LANES.brainstorm)?.title).toBe("Decided");
    expect(decidedLane(LANES.meeting)).toBeNull();
  });

  it("stores each part at its own place, and refuses what it cannot read", () => {
    expect(validEntry(CALL_ID, call("c1").value)).toBeNull();
    expect(validEntry("elsewhere", call("c1").value)).toBe("The card on the table has its own place in a session.");
    expect(validEntry(CALL_ID, card("c1", "x").value)).toBe("This place holds the card on the table.");
    expect(validEntry(agreeId("c1", "ben"), agree("c1", ben, 1).value)).toBeNull();
    expect(validEntry(agreeId("c1", "cy"), agree("c1", ben, 1).value)).toBe("An agreement has its own place in a session.");
    expect(validEntry(sealedId("c1"), sealed("c1", [ben]).value)).toBeNull();
    expect(validEntry(sealedId("c2"), sealed("c1", [ben]).value)).toBe("A decided card has its own place in a session.");
    expect(itemProblem({ t: "sealed", card: "c1", with: [{ id: "", name: "x" }], by: ana, at: 1 })).toBe("The decision does not say who agreed.");
    expect(itemProblem({ t: "call", card: "", by: ana, at: 1 })).toBe("Say which card goes on the table.");
    expect(itemProblem({ t: "agree", card: "c1", extra: 1, by: ana, at: 1 })).toBe("The agreement cannot be read.");
    expect(agreeProblem({ t: "agree", card: "c1" })).toBeNull();
  });

  it("counts a card on the table, agreed to or decided as taken up", () => {
    expect(takenUp([call("c1")], "c1")).toBe(true);
    expect(takenUp([agree("c1", ben, 1)], "c1")).toBe(true);
    expect(takenUp([sealed("c1", [ben])], "c1")).toBe(true);
    expect(takenUp([sealed("c1", [ben])], "c2")).toBe(false);
  });

  it("lists what was agreed together in the summary, first decided first", () => {
    const cards = new Map<string, Card>([["c1", card("c1", "Lunch").value as Card], ["c2", card("c2", "Demo").value as Card]]);
    const s = new Map<string, Sealed>([
      ["c1", sealed("c1", [ana, ben], 30).value as Sealed],
      ["c2", sealed("c2", [cy], 20).value as Sealed],
    ]);
    expect(sealedSummary(s, cards)).toBe("\n## Agreed together\n\n- Demo (Cy)\n- Lunch (Ana and Ben)\n");
    expect(sealedSummary(new Map(), cards)).toBe("");
  });
});
