import { expect, it } from "vitest";
import { devicesOf, lastActive } from "./lastActive";
import type { Device } from "./types";

const device = (id: string, over: Partial<Device> = {}): Device => ({ id, userId: "ben", name: id, os: "macos", miniVersion: "1", status: "approved", ...over });

it("lists a person's own devices, the waiting one first, without the revoked ones", () => {
  const all = [device("old", { lastSeenAt: 1 }), device("new", { lastSeenAt: 9 }), device("asks", { status: "pending" }), device("gone", { status: "revoked" }), device("hers", { userId: "cleo" })];
  expect(devicesOf(all, "acct/ben").map((d) => d.id)).toEqual(["asks", "new", "old"]);
});

it("takes the newest of the devices and the log", () => {
  expect(lastActive([device("a", { lastSeenAt: 5 }), device("hers", { userId: "cleo", lastSeenAt: 99 })], "ben", 7)).toBe(7);
  expect(lastActive([device("a", { lastSeenAt: 8, status: "revoked" })], "ben", null)).toBe(8);
});

it("says never only when both were read", () => {
  expect(lastActive([], "ben", null)).toBeNull();
  expect(lastActive([], "ben", undefined)).toBeUndefined();
  expect(lastActive(undefined, "ben", null)).toBeUndefined();
  expect(lastActive(undefined, "ben", 4)).toBe(4);
});
