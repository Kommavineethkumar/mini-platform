// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { asText, howLong, quietSince, standingBlockers } from "../src/standing";
import { body, local, post } from "./labsHarness";

const ana = { id: "ana", name: "Ana" }, ben = { id: "ben", name: "Ana" };
const wd = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "long" });
const D = (d: number, h = 12) => local(2026, 12, d, h);

it("gathers each person's latest blockers, counts them in a row by their words, oldest first", () => {
  const list = standingBlockers([
    post("a3", D(16), body("", "", "- Waiting for keys\n- New one"), ana),
    post("b2", D(15), body("", "", "* No test phone"), ben),
    post("a2", D(15), body("", "", "waiting for KEYS."), ana),
    post("b1", D(10), body("", "", "- No test phone\n- Solved since"), ben),
    post("a1", D(14), body("", "", "1. Waiting for keys!"), ana),
    post("a0", D(9), body("", "", ""), ana),
    post("a-1", D(8), body("", "", "- Waiting for keys"), ana),
  ], true);
  expect(list.map(s => [s.text, s.update, s.times, s.since])).toEqual([["No test phone", "b2", 2, D(10)], ["Waiting for keys", "a3", 3, D(14)], ["New one", "a3", 1, D(16)]]);
  expect(list.map(s => howLong(s, D(16)))).toEqual([`In 2 check-ins, since ${wd(D(10))}`, `In 3 check-ins, since ${wd(D(14))}`, "Written once, today"]);
});
it("leaves out what a later check-in no longer says, other shapes, and people it cannot tell apart", () => {
  expect(standingBlockers([post("2", D(16), body("- Got keys", "", ""), ana), post("1", D(15), body("", "", "- Keys"), ana)], true)).toEqual([]);
  expect(standingBlockers([post("snap", D(16), "Release snapshot captured.", ana), post("1", D(15), body("", "", "- Keys"), ana)], true).map(s => s.update)).toEqual(["1"]);
  expect(standingBlockers([post("1", D(15), body("", "", "- Keys"), { name: "Ana" })], true)).toEqual([]);
  expect(standingBlockers([post("1", D(15), body("", "", "- Keys\n- N/A"))], false).map(s => s.text)).toEqual(["Keys"]);
});
it("does not claim to know what is not loaded", () => {
  const full = Array.from({ length: 50 }, (_, i) => post(`p${i}`, D(16) - i * 3_600_000, body("", "", "- Keys"), i % 2 ? ana : ben));
  const [first] = standingBlockers(full, true);
  if (!first) throw new Error("Missing row");
  expect(howLong(first, D(16))).toMatch(/^In at least 25 check-ins, since .+ or before$/);
  expect(standingBlockers(full.slice(0, 49), true)[0]?.more).toBe(false);
  expect(standingBlockers(full, false)[0]?.more).toBe(false);
});
it("says when someone has been quiet, and copies whole dates", () => {
  const now = local(2027, 1, 4), list = standingBlockers([post("2", D(20), body("", "", "- Keys"), ana), post("1", D(18), body("", "", "- Keys"), ana), post("b", now, body("", "", "- Phone"), ben)], true);
  const date = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  expect(list.map(s => quietSince(s, now))).toEqual([`last check-in on ${date(D(20))}`, ""]);
  expect(asText(list, now)).toBe(`Still in the way\n- Keys (Ana, in 2 check-ins, since ${date(D(18))}, last check-in on ${date(D(20))})\n- Phone (Ana, written once, on ${date(now)})`);
});
it("words two check-ins on one day, also when the clocks change that night", () => {
  const [row] = standingBlockers([post("2", local(2026, 10, 25, 20), body("", "", "- Keys")), post("1", local(2026, 10, 25, 1), body("", "", "- Keys"))], false);
  if (!row) throw new Error("Missing row");
  expect(howLong(row, local(2026, 10, 25, 21))).toBe("In 2 check-ins, today");
  expect(howLong(row, local(2026, 10, 26, 1))).toBe("In 2 check-ins, yesterday");
});
