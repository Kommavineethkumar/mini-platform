import { expect, it } from "vitest";
import { packetHistoryOf, packetLineageOf } from "./packetHistory";

const packetId = "stable-packet-fixture";
const item = (revision: number) => ({ revision, snapshotId: `snap_${revision}`, readable: true, publishedAt: 1 });

it("requires stable metadata and never accepts a malformed revision", () => {
  expect(packetLineageOf({ packetId, revision: 3 })).toEqual({ packetId, revision: 3 });
  expect(packetLineageOf({ packetId: "a title", revision: 3 })).toBeUndefined();
  expect(packetLineageOf({ packetId, revision: "3" })).toBeUndefined();
});

it("refuses a misrouted or nonadvancing history page", () => {
  const page = { packetId, revisions: [item(3), item(2)], nextBefore: 2 };
  expect(packetHistoryOf(page, packetId, 4)).toEqual({ revisions: page.revisions, nextBefore: 2 });
  expect(() => packetHistoryOf({ ...page, packetId: "another-packet-id" }, packetId)).toThrow();
  expect(() => packetHistoryOf(page, packetId, 3)).toThrow();
  expect(() => packetHistoryOf({ ...page, nextBefore: 3 }, packetId)).toThrow();
  expect(() => packetHistoryOf({ ...page, revisions: [item(3), { ...item(2), snapshotId: "snap_3" }] }, packetId)).toThrow();
});
