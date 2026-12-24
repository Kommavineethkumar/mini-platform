// Doorway (Labs) in Creative: its own switch, declared in the manifest and off by default.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { doorwayLab, trackPresence } from "@mini/kit";
import { sessionPeople } from "../src/rooms";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string; type: string; title: string; description: string; default: unknown }[] };

describe("Doorway switch", () => {
  it("is a boolean app setting, off by default", () => {
    expect(manifest.settings?.find((s) => s.key === "labsDoorway")).toMatchObject({ type: "boolean", default: false });
  });
  it("is named in plain words, and a search for the old name still finds it", () => {
    const s = manifest.settings?.find((x) => x.key === "labsDoorway");
    expect(s?.title).toBe("Labs: People arriving and leaving in Creative");
    expect(s?.title).not.toContain("Doorway");
    expect(s?.description).toContain("Doorway");
  });
  it("turns on only for an explicit true", () => {
    expect(doorwayLab({})).toBe(false);
    expect(doorwayLab({ labsDoorway: 1 })).toBe(false);
    expect(doorwayLab({ labsDoorway: true })).toBe(true);
  });
});

describe("Creative session header", () => {
  const first = { id: "b", session: "one", name: "Bob", role: "member", hue: 2 };
  const reopened = { ...first, session: "two" };

  it("neither duplicates a quick return nor announces a departure when the old connection expires", () => {
    const before = trackPresence(null, sessionPeople([first]), 0);
    const overlap = trackPresence(before.track, sessionPeople([first, reopened]), 1000);
    expect(overlap.track.items).toHaveLength(1);
    expect(overlap.events).toEqual([]);
    const after = trackPresence(overlap.track, sessionPeople([reopened]), 45000);
    expect(after.events).toEqual([]);
    expect(trackPresence(after.track, [], 50000).events.map(e => e.kind)).toEqual(["leave"]);
    expect([first.session, reopened.session]).toEqual(["one", "two"]);
  });

  it("does not group blank identities together or invent a person without any key", () => {
    const blank = { ...first, id: "" };
    const other = { ...reopened, id: " " };
    expect(sessionPeople([blank, other, { ...blank, session: "" }])).toEqual([blank, other]);
  });

  it("keeps distinct people with the same name and projects only the current room", () => {
    const other = { ...first, id: "c", session: "three", role: "viewer", hue: 3 };
    expect(sessionPeople([first, other, reopened])).toEqual([
      { id: "b", name: "Bob", role: "member", hue: 2 },
      { id: "c", name: "Bob", role: "viewer", hue: 3 },
    ]);
    expect(sessionPeople([other])).toHaveLength(1);
    expect(sessionPeople([])).toEqual([]);
  });
});
