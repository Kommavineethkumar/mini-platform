import { expect, it } from "vitest";
import { matchListings } from "./sections/Catalog";
import type { Listing } from "./types";

const listing = (over: Partial<Listing>): Listing => ({ id: "l", packageId: "pkg.notes", version: "1.2.0", requestedBy: "u1", requestedAt: 1, ...over } as Listing);

it("finds catalog listings by app name, package, version or requester", () => {
  const rows = [listing({ id: "a", name: "Notes", requestedByName: "Ana" }), listing({ id: "b", packageId: "pkg.board", name: "Board", version: "3.0.1", requestedBy: "u2" })];
  const ids = (q: string) => matchListings(rows, q, (u) => (u === "u2" ? "Rosa" : "")).map((l) => l.id);
  expect(ids("")).toEqual(["a", "b"]);
  expect(ids("NOTES")).toEqual(["a"]);
  expect(ids("pkg.board")).toEqual(["b"]);
  expect(ids("3.0")).toEqual(["b"]);
  expect(ids("rosa")).toEqual(["b"]);
  expect(ids("ana")).toEqual(["a"]);
  expect(ids("zzz")).toEqual([]);
});
