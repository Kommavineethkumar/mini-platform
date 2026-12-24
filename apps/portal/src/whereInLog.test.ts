import { expect, it } from "vitest";
import type { Address, ChatMessage } from "@mini/types";
import { belowWords, cameSince, firstNew, linesOver, newIsFurtherBack } from "./whereInLog";

const me = "user:amy" as Address, bea = "user:bea";
const noon = new Date(2026, 11, 24, 12).getTime(), DAY = 86_400_000;
const msg = (seq: number, from: string, at = noon, more: object = {}) => ({ id: `m${seq}`, conversation: "c", seq, from, body: "x", mentions: [], hops: 0, at, ...more }) as unknown as ChatMessage;

it("starts the new ones at the first message of somebody else after what was read", () => {
  const list = [msg(1, bea), msg(2, me), msg(3, me), msg(4, bea), msg(5, bea)];
  expect(firstNew(list, me, 2, false)).toBe(list[3]);
  expect(firstNew(list, me, 5, false)).toBeNull();
  expect(firstNew([msg(1, bea), msg(2, me, noon, { pending: true, clientId: "a" })], me, 1, false)).toBeNull();
});

it("draws no line in a conversation that was never read, and none over the wrong message", () => {
  const list = [msg(40, bea), msg(41, bea)];
  expect(firstNew(list, me, 0, false)).toBeNull();
  expect(firstNew(list, me, 12, true)).toBeNull();
  expect(newIsFurtherBack(list, me, 12, true)).toBe(true);
  expect(newIsFurtherBack(list, me, 12, false)).toBe(false);
  expect(newIsFurtherBack(list, me, 40, true)).toBe(false);
  expect(newIsFurtherBack(list, me, 0, true)).toBe(false);
});

it("says the day over its first message, and nothing over a conversation of today", () => {
  const list = [msg(1, bea, noon - 3 * DAY), msg(2, bea, noon - 3 * DAY + 60_000), msg(3, bea, noon - DAY), msg(4, bea, noon)];
  const over = linesOver(list, list[3]!, noon);
  expect([...over.keys()]).toEqual([0, 2, 3]);
  expect(over.get(0)?.day).toContain("21");
  expect(over.get(2)).toEqual({ day: "Yesterday" });
  expect(over.get(3)).toEqual({ day: "Today", fresh: true });
  expect(linesOver([msg(1, bea)], null, noon).size).toBe(0);
  expect(linesOver([msg(1, bea, Number.NaN)], null, noon).size).toBe(0);
});

it("counts what others wrote since the reader left the end", () => {
  expect(cameSince([msg(1, bea), msg(2, me), msg(3, bea)], me, 1)).toBe(1);
  expect([0, 1, 4].map(belowWords)).toEqual(["Newest", "1 new message", "4 new messages"]);
});
