// Send later and saved messages: the times offered, what a field may say, and how a list reads.
import { expect, it } from "vitest";
import { firstPick, inOrder, lineOf, parseLater, parseSaved, remindText, timeOf, timesFrom, waitingLine, type Later } from "./ownMessages";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime(); // December 2026: the 24th is a Thursday
const offered = (now: number) => timesFrom(now).map((t) => [t.id, new Date(t.at).getDate(), new Date(t.at).getHours(), new Date(t.at).getMinutes()]);

it("offers times that are still to come, and says no time twice", () => {
  expect(offered(at(24, 10, 2))).toEqual([["hour", 24, 11, 5], ["evening", 24, 18, 0], ["tomorrow", 25, 9, 0], ["monday", 28, 9, 0]]);
  expect(offered(at(24, 6, 0)).map((x) => x[0])).toEqual(["hour", "morning", "tomorrow", "monday"]);
  expect(offered(at(24, 17, 0)).map((x) => x[0])).toEqual(["hour", "tomorrow", "monday"]);
  // On a Sunday tomorrow is Monday; on a Monday it is the next one.
  expect(offered(at(27, 20)).map((x) => x[0])).toEqual(["hour", "tomorrow"]);
  expect(offered(at(28, 20)).at(-1)).toEqual(["monday", 4, 9, 0]);
  for (let h = 0; h < 24; h++) for (const t of timesFrom(at(24, h, 59))) expect(t.at).toBeGreaterThan(at(24, h, 59));
});

it("takes a day and a time that is to come, within a year", () => {
  const now = at(24, 10);
  expect(timeOf(firstPick(now), now)).toEqual({ at: at(25, 9) });
  for (const [field, words] of [["", /Choose a day/], ["2026-12-24T10:00", /still to come/], ["2028-01-01T10:00", /within a year/]] as const) expect((timeOf(field, now) as { wrong: string }).wrong).toMatch(words);
});

it("says what waits: the next one, how many, and first the one that did not go", () => {
  const now = at(24, 10), one = (id: string, sendAt: number, more: Partial<Later> = {}): Later => ({ id, conversation: "c1", body: `Hello @{user:bea} ${id}`, sendAt, ...more }), names = { "user:bea": "Bea" };
  expect(waitingLine([], names, now)).toBeNull();
  expect(waitingLine([one("a", at(25, 9))], names, now)).toMatchObject({ failed: false, lead: expect.stringMatching(/^Goes out tomorrow at 9/), words: "Hello @Bea a" });
  expect(waitingLine([one("a", at(26, 9)), one("b", at(25, 9))], names, now)?.lead).toMatch(/^2 messages go out later, the next tomorrow/);
  expect(waitingLine([one("a", at(24, 11)), one("b", at(24, 9), { failed: "No" })], names, now)).toEqual({ failed: true, lead: "A message was not sent.", words: "Hello @Bea b" });
  expect(inOrder([one("a", 3), one("b", 2), one("c", 9, { failed: "No" })]).map((x) => x.id)).toEqual(["c", "b", "a"]);
  expect(remindText({ remindAt: at(24, 11) }, now)).toMatch(/^Reminds you today at 11/);
  expect([remindText({ remindedAt: at(23, 9) }, now).startsWith("Reminded you yesterday"), remindText({}, now)]).toEqual([true, ""]);
  expect(lineOf("Hi\nthere", {})).toBe("Hi there");
});

it("reads what the portal gives, and nothing that is not whole", () => {
  expect(parseLater({ id: "l", conversation: "c", body: "x", sendAt: 1, failed: "", subject: null })).toEqual({ id: "l", conversation: "c", body: "x", sendAt: 1 });
  expect([parseLater(null), parseLater({ id: "l", conversation: "c", body: "x" }), parseSaved({ id: "m" })]).toEqual([null, null, null]);
  expect(parseSaved({ id: "m", conversation: "c", savedAt: 1, remindAt: 2, message: { id: "m" } })).toEqual({ id: "m", conversation: "c", savedAt: 1, remindAt: 2 });
});
