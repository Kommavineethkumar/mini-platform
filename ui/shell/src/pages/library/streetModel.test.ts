// A street, not a store (labs.street): how the catalogue is laid out as a street, and what each shop says.
import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import type { RichEntry } from "./logic";
import { buildStreet, onHighStreet, plaqueOf, readStreetView, saveStreetView, shopOf, shopState, step, STREET_VIEW_KEY } from "./streetModel";
import { hereWords } from "../common/hereWords";

const TREE: ContextsTree = {
  local: [], active: { kind: "workspace", id: "local" } as never,
  accounts: [{ id: "prt_1", portalUrl: "https://portal.test", user: { id: "u1", email: "me@test", name: "Me" }, orgs: [
    { id: "org_h", name: "Halcyon Works", role: "member", workspaces: [{ id: "ws_d", name: "Design", role: "member", projects: [{ id: "prj_a", name: "Atlas", role: "member" }] }] },
  ] }],
};

const entry = (o: Partial<RichEntry> & { name: string }): RichEntry => ({
  packageId: `dev.test.${o.name.toLowerCase().replace(/\W+/g, "")}`, version: "1.0.0", publisher: "Halcyon Works", description: `${o.name} does one thing`,
  category: "productivity", scopeKind: "org", scopeId: "org_h", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
} as RichEntry);

describe("the high street", () => {
  it("is your organisations' listings from a connected portal, and nothing else", () => {
    expect(onHighStreet(entry({ name: "A" }))).toBe(true);
    expect(onHighStreet(entry({ name: "A", scopeKind: "workspace", scopeId: "ws_d" }))).toBe(true);
    expect(onHighStreet(entry({ name: "A", scopeKind: "project", scopeId: "prj_a" }))).toBe(true);
    expect(onHighStreet(entry({ name: "A", scopeKind: "public", scopeId: undefined }))).toBe(false);
    expect(onHighStreet(entry({ name: "A", scopeKind: "user", scopeId: undefined }))).toBe(false);
    // Mini's own bundled catalogue is never "approved by your organisation", whatever scope it claims.
    expect(onHighStreet(entry({ name: "A", source: "local" }))).toBe(false);
  });

  it("puts a plaque on each shop naming who approved it and for where", () => {
    expect(plaqueOf(entry({ name: "A" }), TREE)).toBe("Approved by Halcyon Works");
    expect(plaqueOf(entry({ name: "A", availability: "required" }), TREE)).toBe("Required by Halcyon Works");
    expect(plaqueOf(entry({ name: "A", scopeKind: "workspace", scopeId: "ws_d" }), TREE)).toBe("Approved for Design");
    expect(plaqueOf(entry({ name: "A", scopeKind: "project", scopeId: "prj_a", availability: "required" }), TREE)).toBe("Required for Atlas");
    expect(plaqueOf(entry({ name: "A", scopeId: "org_unknown" }), TREE)).toBe("Approved by your organisation");
    expect(plaqueOf(entry({ name: "A" }), undefined)).toBe("Approved by your organisation");
  });

  it("is named after the organisation when there is one, and sorted by name", () => {
    const s = buildStreet([entry({ name: "Team board" }), entry({ name: "Focus" }), entry({ name: "Reader" })], TREE);
    expect(s.title).toBe("Halcyon Works high street");
    expect(s.high.map((x) => x.name)).toEqual(["Focus", "Reader", "Team board"]);
    expect(s.lanes).toEqual([]);
    expect(buildStreet([entry({ name: "A", scopeKind: "workspace", scopeId: "ws_d" })], TREE).title).toBe("Your high street");
    expect(buildStreet([entry({ name: "A" })], undefined).title).toBe("Your high street");
  });
});

describe("the makers' lanes", () => {
  const street = buildStreet([
    entry({ name: "Team board" }),
    entry({ name: "Terminal Buddy", publisher: "Lumen Labs", scopeKind: "public", scopeId: undefined }),
    entry({ name: "GitLens Lite", publisher: "Lumen Labs", scopeKind: "public", scopeId: undefined }),
    entry({ name: "Meeting Notes", publisher: "Okra Tools", scopeKind: "public", scopeId: undefined }),
    entry({ name: "Notes", publisher: "Mini", source: "local", scopeKind: "public", scopeId: undefined }),
    entry({ name: "Fake Notes", publisher: "Mini", scopeKind: "public", scopeId: undefined }),
    entry({ name: "My tool", publisher: "Me", scopeKind: "user", scopeId: undefined }),
  ], TREE);

  it("groups everything off the high street by maker, Mini's own first, then portal makers, then your private listings", () => {
    expect(street.lanes.map((l) => [l.maker, l.from, l.shops.map((s) => s.name)])).toEqual([
      ["Mini", "Comes with Mini", ["Notes"]],
      ["Lumen Labs", "Listed on a connected portal", ["GitLens Lite", "Terminal Buddy"]],
      ["Mini", "Listed on a connected portal", ["Fake Notes"]],
      ["Okra Tools", "Listed on a connected portal", ["Meeting Notes"]],
      ["Me", "Listed for you only", ["My tool"]],
    ]);
  });

  it("never lets a portal listing that calls itself Mini join Mini's built-in lane", () => {
    const builtin = street.lanes.filter((l) => l.from === "Comes with Mini");
    expect(builtin).toHaveLength(1);
    expect(builtin.flatMap((l) => l.shops).every((s) => s.entry.source === "local")).toBe(true);
  });

  it("walks the high street first, then each lane in order", () => {
    expect(street.order.map((s) => s.name)).toEqual(["Team board", "Notes", "GitLens Lite", "Terminal Buddy", "Fake Notes", "Meeting Notes", "My tool"]);
    expect(new Set(street.order.map((s) => s.key)).size).toBe(street.order.length);
  });
});

describe("a shop's state", () => {
  it("is boarded up when the portal operator blocked the version here, and says only what is known", () => {
    const at = Date.UTC(2026, 10, 3, 12);
    const s = shopState(entry({ name: "Pie-O-Matic", installed: true, blocked: { version: "1.0.0", blockedAt: at } }));
    expect(s.state).toBe("boarded");
    expect(s.why).toContain("Version 1.0.0 was blocked by your portal’s operator on ");
    expect(s.why).toContain("Your copy keeps working");
    expect(s.why).toContain("ask your admin");
    expect(shopState(entry({ name: "P", blocked: { version: "2.0.0" } })).why).toContain("It can’t be installed.");
  });

  it("is closed for now when the organisation rolled the copy here back", () => {
    const s = shopState(entry({ name: "P", installed: true, rollout: { rollBack: true, stage: "rolledBack", fromVersion: "1.0.0", toVersion: "1.1.0" } }));
    expect(s).toEqual({ state: "closed", why: "Your organisation rolled 1.1.0 back. You can stay on 1.0.0 until an admin allows it again." });
    expect(shopState(entry({ name: "P", rollout: { rollBack: true, stage: "rolledBack", fromVersion: "1.0.0" } })).state).toBe("open");
  });

  it("offers Add only to an open shop you don't have, and lights the lamp for one you do", () => {
    const open = shopOf(entry({ name: "Focus" }), TREE);
    expect([open.canAdd, open.lamp, open.plaque]).toEqual([true, "Not installed", "Approved by Halcyon Works"]);
    const mine = shopOf(entry({ name: "Focus", installed: true }), TREE);
    expect([mine.canAdd, mine.lamp]).toEqual([false, "You have this"]);
    const update = shopOf(entry({ name: "Focus", installed: true, updateAvailable: true }), TREE);
    expect([update.update, update.lamp]).toEqual([true, "Update waiting"]);
    const boarded = shopOf(entry({ name: "Pie", blocked: { version: "1.0.0" }, updateAvailable: true }), TREE);
    expect([boarded.canAdd, boarded.update, boarded.lamp]).toEqual([false, false, "Boarded up"]);
  });

  it("says what it can touch from the listing, and nothing when the listing doesn't say", () => {
    const s = shopOf(entry({ name: "Focus", capabilities: [{ id: "storage.kv", reason: "Keep sessions" }] as never }), TREE);
    expect(s.touch).toEqual([{ title: "Its own storage", sentence: hereWords("Keep its own data on this computer"), sensitive: false }]);
    expect(shopOf(entry({ name: "Focus", capabilities: [] }), TREE).touch).toEqual([]);
    expect(shopOf(entry({ name: "Focus" }), TREE).touch).toBeNull();
    // The host's catalogue keeps the list in the manifest.
    expect(shopOf(entry({ name: "Focus", manifest: { capabilities: [{ id: "storage.kv", reason: "Keep sessions" }] } } as never), TREE).touch?.[0]?.title).toBe("Its own storage");
  });

  it("says where it stands in a line for its door", () => {
    expect(shopOf(entry({ name: "Focus" }), TREE).where).toBe("On your high street: approved by Halcyon Works.");
    expect(shopOf(entry({ name: "Notes", publisher: "Mini", source: "local", scopeKind: "public" }), TREE).where).toBe("Comes with Mini, in Mini’s lane.");
  });
});

describe("walking with the keyboard", () => {
  it("steps along the shops in order and stops at the ends", () => {
    expect(step(0, 3, "ArrowRight")).toBe(1);
    expect(step(1, 3, "ArrowDown")).toBe(2);
    expect(step(2, 3, "ArrowRight")).toBe(2);
    expect(step(2, 3, "ArrowLeft")).toBe(1);
    expect(step(0, 3, "ArrowUp")).toBe(0);
    expect(step(1, 3, "Home")).toBe(0);
    expect(step(0, 3, "End")).toBe(2);
    expect(step(0, 3, "Enter")).toBeNull();
    expect(step(0, 0, "ArrowRight")).toBeNull();
  });
});

describe("the view switch", () => {
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };
  it("starts on the street and remembers Plain list on this device", () => {
    const s = store();
    expect(readStreetView(s)).toBe("street");
    saveStreetView("list", s);
    expect(s.m.get(STREET_VIEW_KEY)).toBe("list");
    expect(readStreetView(s)).toBe("list");
    saveStreetView("street", s);
    expect(readStreetView(s)).toBe("street");
  });
  it("reads as the street when storage is refused", () => {
    const refused = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
    expect(readStreetView(refused)).toBe("street");
    expect(() => saveStreetView("list", refused)).not.toThrow();
  });
});
