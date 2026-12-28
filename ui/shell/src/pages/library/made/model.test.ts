import { expect, it } from "vitest";
import type { CoreEntry } from "../../../state/coreRooms";
import { madeDrafts, matchesMade } from "./model";

const card = (o: object = {}, e: Partial<CoreEntry> = {}): CoreEntry => ({ id: "app~lunch~u1", by: "u1", at: 5, seq: 1, value: { v: 1, name: "Lunch picker", about: "Where we eat", by: "Asha", number: 3, question: "Is the list clear?", ...o }, ...e });

it("reads what a teammate shows, newest first, and knows the person's own", () => {
  const got = madeDrafts([card(), card({ name: "Rota", by: "Ravi" }, { id: "app~rota~me", by: "me", at: 9 })], "me");
  expect(got.map((d) => [d.name, d.by, d.mine, d.number])).toEqual([["Rota", "Ravi", true, 3], ["Lunch picker", "Asha", false, 3]]);
});
it("leaves out what is not under its writer's own name, what is no card, and a version suggested for another app", () => {
  expect(madeDrafts([
    card({}, { by: "u2" }), card({}, { id: "say~x~u1" }), card({}, { id: "app~../x~u1" }), card({ v: 2 }), card({}, { value: "x" }), card({}, { value: null }), card({ of: { app: "app~a~u2" } }),
  ], "me")).toEqual([]);
});
it("puts a stranger's words on one line, short, and never fails on the wrong kind", () => {
  const [d] = madeDrafts([card({ name: `A\n\u0000B${"x".repeat(200)}`, about: 7, by: "", number: -1, question: {} })], undefined);
  expect(d?.name.startsWith("A Bx")).toBe(true);
  expect(d?.name.length).toBe(80);
  expect([d?.about, d?.by, d?.number, d?.question]).toEqual(["", "A teammate", 1, ""]);
});
it("reads no more than a page can show", () => {
  expect(madeDrafts(Array.from({ length: 900 }, (_, i) => card({}, { id: `app~a${i}~u1` })), "me")).toHaveLength(200);
});
it("finds an app by any of its words", () => {
  const a = { name: "Lunch picker", about: "Where we eat", by: "Asha" };
  expect([matchesMade(a, "asha lunch"), matchesMade(a, "EAT"), matchesMade(a, "lunch rota"), matchesMade(a, " ")]).toEqual([true, true, false, true]);
});
