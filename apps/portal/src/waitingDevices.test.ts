import { expect, it } from "vitest";
import type { Device } from "./types";
import { approvedAllWords, sameNameInUse, waitingGroups } from "./waitingDevices";

const device = (id: string, userId: string, over: Partial<Device> = {}): Device => ({ id, userId, name: id, os: "macos", miniVersion: "1", status: "pending", ...over });

it("puts one person's waiting devices together, the longest wait first", () => {
  const all = [device("b2", "ben", { createdAt: 5 }), device("c1", "cleo", { createdAt: 3 }), device("b1", "ben", { createdAt: 1 }), device("old", "ben", { status: "approved" })];
  expect(waitingGroups(all).map((g) => [g.userId, g.devices.map((d) => d.id)])).toEqual([["ben", ["b1", "b2"]], ["cleo", ["c1"]]]);
});

it("knows a name that the same person already uses, and no other", () => {
  const waits = device("new", "ben", { name: "Studio  laptop" });
  const used = (over: Partial<Device>) => sameNameInUse(waits, [waits, device("old", "ben", { name: "studio laptop ", status: "approved", ...over })]);
  expect(used({})).toBe(true);
  expect(used({ status: "revoked" })).toBe(false);
  expect(used({ status: "pending" })).toBe(false);
  expect(used({ userId: "cleo" })).toBe(false);
  expect(sameNameInUse(waits, [waits])).toBe(false);
});

it("says how many were approved", () => {
  expect(approvedAllWords(3, 3)).toBe("3 devices approved");
  expect(approvedAllWords(1, 3)).toBe("1 of 3 devices approved. Try again for the rest.");
  expect(approvedAllWords(0, 2)).toBe("No device was approved. Try again.");
});
