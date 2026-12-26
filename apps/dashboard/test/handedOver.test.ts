import { expect, it } from "vitest";
import type { AwayNow } from "../src/core/duties";
import { handedOver } from "../src/core/handedOver";

const away = (name: string, yours = false): AwayNow => ({ name, until: "until Monday", cover: "", yours });
const l = (state: string, who?: string, yours?: true) => ({ text: "Book the room", state, ...(who ? { who } : {}), ...(yours ? { yours } : {}) });
const out = (...handovers: object[]) => ({ known: true, handovers });

it("says how many are with whom, mine first and nobody's last, and never what they are", () => {
  const [ben] = handedOver(out({ name: "Ben", back: "2026-01-19", lines: [l("nobody"), l("has", "Cleo"), l("done", "Cleo"), l("has", "Asha", true), l("asked", "Asha", true), l("asked", "Sam"), l("left", "Sam")] }), [away("ben")]);
  expect(ben).toEqual({ name: "ben", yours: false, open: true, words: "1 waits for your answer, 1 with you, 1 with Cleo, 1 not answered yet, 1 done, 1 left for later, 1 with nobody" });
  expect(ben?.words).not.toContain("Book");
});

it("names two who have most, and counts the others", () => {
  expect(handedOver(out({ name: "Ben", lines: [l("has", "Cleo"), l("has", "Sam"), l("has", "Sam"), l("has", "Rico"), l("has", "Dana")] }), [away("Ben")])[0]?.words).toBe("2 with Sam, 1 with Cleo, 2 with others");
});

it("says nothing where the name could be somebody else, and nothing of whoever is here or handed over nothing", () => {
  const ben = { name: "Ben", lines: [l("nobody")] };
  expect(handedOver(out(ben, ben), [away("Ben")])).toEqual([]);
  expect(handedOver(out(ben), [away("Ben"), away("Ben")])).toEqual([]);
  expect(handedOver(out(ben), [away("Rico")])).toEqual([]);
  // My own is known by more than its name.
  expect(handedOver(out(ben, { ...ben, yours: true }), [away("Ben", true)])).toMatchObject([{ yours: true, words: "1 with nobody" }]);
});

it("reads nothing out of an answer that is private, broken or from an older Check-ins", () => {
  for (const o of [null, undefined, "x", {}, { handovers: "x" }, { ...out({ name: "Ben", lines: [l("nobody")] }), private: true }, out(), out({ name: "Ben", lines: [] }), out({ name: "Ben", lines: [null, { state: "odd" }] }), out({ name: 4, lines: [l("nobody")] })]) expect(handedOver(o, [away("Ben")])).toEqual([]);
});
