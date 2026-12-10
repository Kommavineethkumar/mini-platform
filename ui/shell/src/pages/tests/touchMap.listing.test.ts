// "What it can touch" on a listing (the Library's App detail, LIB-02): pure helpers. A listing grants nothing, so every
// line it asks for is lit and none is off; an update on offer marks what it adds and what it no longer asks for.
import { describe, expect, it } from "vitest";
import { listingKnowsDiff, listingLines, listingSentences, touchAreas } from "../common/touchMap";

const asked = [
  { id: "storage.kv" },
  { id: "host.pty", reason: "Run your build" },
  { id: "net.fetch", hosts: ["api.example.com"] },
  { id: "host.pty" },
] as const;

describe("a listing's map", () => {
  it("lights every line it asks for once, with automatic ones marked, and switches nothing off", () => {
    const lines = listingLines(asked as never);
    expect(lines.map((l) => l.id)).toEqual(["storage.kv", "host.pty", "net.fetch"]);
    expect(lines.every((l) => l.on && !l.isNew && !l.dropped)).toBe(true);
    expect(lines.find((l) => l.id === "storage.kv")?.autoGranted).toBe(true);
    expect(lines.find((l) => l.id === "host.pty")).toMatchObject({ reason: "Run your build", autoGranted: false });
    const tiles = touchAreas(lines).flatMap((a) => a.tiles);
    expect(tiles.some((t) => t.state === "off")).toBe(false);
    expect(tiles.find((t) => t.id === "host.pty")).toMatchObject({ state: "lit", amber: true });
  });

  it("marks what an update adds from the catalogue, and what the installed copy asked for and this one does not", () => {
    const lines = listingLines(asked as never, { added: [{ id: "net.fetch", change: "wider" }, { id: "vault", change: "new", reason: "Keep your keys" }], installed: ["storage.kv", "host.pty", "net.fetch", "host.git"] });
    expect(lines.find((l) => l.id === "net.fetch")).toMatchObject({ isNew: true, change: "wider" });
    // An added line the listing's own list left out is still drawn, lit and new.
    expect(lines.find((l) => l.id === "vault")).toMatchObject({ on: true, isNew: true, change: "new", reason: "Keep your keys" });
    expect(lines.find((l) => l.id === "host.git")).toMatchObject({ dropped: true, on: false });
    expect(listingSentences(lines, { version: "1.3.0", installedVersion: "1.2.0", update: { added: [], installed: [] } }))
      .toEqual(["1.3.0 adds Vault.", "Network reaches further than before.", "1.2.0 already asked for its own storage and Terminal.", "It no longer asks for Git."]);
  });

  it("without the catalogue's word, compares with the installed asks", () => {
    const lines = listingLines(asked as never, { installed: ["storage.kv", "host.pty"] });
    expect(lines.filter((l) => l.isNew).map((l) => [l.id, l.change])).toEqual([["net.fetch", "new"]]);
  });

  it("an empty catalogue list never hides a line the installed copy did not ask for", () => {
    const update = { added: [], installed: ["host.pty"] };
    const lines = listingLines(asked as never, update);
    // Network is new; its own storage is granted without asking, which the catalogue never counts.
    expect(lines.filter((l) => l.isNew).map((l) => [l.id, l.change])).toEqual([["net.fetch", "new"]]);
    expect(listingSentences(lines, { version: "1.3.0", update })[0]).toBe("1.3.0 adds Network.");
  });

  it("says nothing about an update it cannot read, and nothing for a plain listing", () => {
    expect(listingKnowsDiff(undefined)).toBe(false);
    expect(listingKnowsDiff({})).toBe(false);
    expect(listingKnowsDiff({ installed: [] })).toBe(true);
    const lines = listingLines(asked as never, {});
    expect(lines.some((l) => l.isNew || l.dropped)).toBe(false);
    expect(listingSentences(lines, { version: "1.3.0", update: {} })).toEqual([]);
    expect(listingSentences(listingLines(asked as never), { version: "1.3.0" })).toEqual([]);
  });
});
