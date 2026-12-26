import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  COLLECTION_APPS_MAX, COLLECTIONS_MAX, PASTE_MAX, adding, cleanName, collectionText, freeName, looking, matchesCollection, moving, movingApp, parseCollections,
  readCollectionText, removing, serializeCollections, withApps, withoutApp, type MyCollection,
} from "./collectionsModel";
import { READY_COLLECTIONS } from "./collectionsReady";

const c = (id: string, name: string, apps: string[] = []): MyCollection => ({ id: `c-${id}000`, name, icon: "star", tone: "blue", apps });
const A = "dev.mini.notes", B = "dev.mini.reader", C = "com.example.maps";

describe("what is stored", () => {
  it("comes back as it was kept", () => {
    const mine = [c("a", "Study", [A, B]), c("b", "Sundays")];
    expect(parseCollections(JSON.parse(JSON.stringify(serializeCollections(mine, []))))).toEqual({ kind: "ok", mine, kept: [] });
    expect(parseCollections(undefined)).toEqual({ kind: "ok", mine: [], kept: [] });
  });
  it("a newer or damaged list is held, not read as empty", () => {
    expect(parseCollections({ v: 2, items: [] })).toEqual({ kind: "held", why: "newer" });
    for (const bad of [[], "x", 3, { items: [] }, { v: 1, items: "x" }]) expect(parseCollections(bad)).toEqual({ kind: "held", why: "damaged" });
  });
  it("an item that can't be read is kept word for word and written back", () => {
    const odd = [{ id: "c-zzzz1", name: "Later", icon: "rocket", tone: "blue", apps: [] }, 7, { ...c("a", "Twin") }, { ...c("d", "Bad app"), apps: ["../etc"] }, { ...c("e", "Too many"), apps: Array.from({ length: COLLECTION_APPS_MAX + 1 }, (_, i) => `a.b${i}`) }];
    const got = parseCollections({ v: 1, items: [c("a", "Study"), ...odd] });
    expect(got).toEqual({ kind: "ok", mine: [c("a", "Study")], kept: odd });
    if (got.kind === "ok") expect(serializeCollections(got.mine, got.kept).items).toEqual([c("a", "Study"), ...odd]);
  });
});

describe("changes", () => {
  const list = [c("a", "One", [A, B]), c("b", "Two"), c("d", "Three")];
  it("adds, moves, renames and removes, and says when there is nothing to do", () => {
    expect(adding(c("e", "Four"))(list)?.map((x) => x.name)).toEqual(["Four", "One", "Two", "Three"]);
    expect(adding(c("a", "Again"))(list)).toBeNull();
    expect(adding(c("e", "Full"))(Array.from({ length: COLLECTIONS_MAX }, (_, i) => c(`x${i}`, `${i}`)))).toBeNull();
    expect(moving("c-d000", -1)(list)?.map((x) => x.name)).toEqual(["One", "Three", "Two"]);
    expect(moving("c-a000", -1)(list)).toBeNull();
    expect(removing("c-b000")(list)?.length).toBe(2);
    expect(looking("c-a000", { name: "  New\nname ", icon: "book", tone: "red" })(list)?.[0]).toMatchObject({ name: "New name", icon: "book", tone: "red", apps: [A, B] });
  });
  it("puts an app in once, back where it stood, and within the limit", () => {
    expect(withApps("c-a000", [B, C, C, "not an id"])(list)?.[0]?.apps).toEqual([A, B, C]);
    expect(withApps("c-a000", [C], 0)(list)?.[0]?.apps).toEqual([C, A, B]);
    expect(withApps("c-a000", [A])(list)).toBeNull();
    expect(withApps("c-b000", Array.from({ length: 60 }, (_, i) => `a.b${i}`))(list)?.[1]?.apps.length).toBe(COLLECTION_APPS_MAX);
    expect(withoutApp("c-a000", A)(list)?.[0]?.apps).toEqual([B]);
    expect(movingApp("c-a000", B, -1)(list)?.[0]?.apps).toEqual([B, A]);
  });
  it("gives a free name", () => {
    expect(freeName("one", list)).toBe("one 2");
    expect(freeName("  ", list)).toBe("Collection");
    expect(cleanName("a\u202eb\u0000 c".padEnd(90, "x")).length).toBeLessThanOrEqual(40);
  });
});

describe("as text", () => {
  const known = new Map([[A, "Notes"], [B, "Reader"], [C, "Maps"]]);
  it("reads back what it wrote, without a link", () => {
    const text = collectionText({ name: "Study", apps: [A, C] }, (id) => known.get(id));
    expect(text).not.toMatch(/https?:/);
    expect(readCollectionText(text, known)).toEqual({ kind: "ok", name: "Study", found: [A, C], unknown: [], over: 0 });
  });
  it("goes by the id, not by the name beside it, and lists what is not here", () => {
    const got = readCollectionText(`# Mine\r\n- Notes (com.evil.app)\n* Maps (${C})\n2. reader\n- ${A}\n- Something else\nhttps://example.com/x`, known);
    expect(got).toEqual({ kind: "ok", name: "Mine", found: [C, B, A], unknown: ["com.evil.app", "Something else"], over: 0 });
  });
  it("says when there is nothing in it, and does not read a very long text", () => {
    expect(readCollectionText(" \n", known).kind).toBe("empty");
    expect(readCollectionText("Hello there", known).kind).toBe("bad");
    expect(readCollectionText("x".repeat(PASTE_MAX + 1), known).kind).toBe("bad");
  });
});

it("is found by its name and by the words it goes by", () => {
  const study = { name: "Plan a trip", words: "travel holiday" };
  for (const q of ["trip", "Plan a", "tri", "holi", "trip travel"]) expect(matchesCollection(study, q), q).toBe(true);
  for (const q of ["", "xyz", "ho", "trip money"]) expect(matchesCollection(study, q), q).toBe(false);
});

describe("the ones that come with Mini", () => {
  const root = join(__dirname, "../../../../apps");
  const ids = new Set(readdirSync(root).flatMap((d) => { const f = join(root, d, "manifest.json"); return existsSync(f) ? [JSON.parse(readFileSync(f, "utf8")).id as string] : []; }));
  it("are made of apps that exist, and say only what their own apps do", () => {
    expect(new Set(READY_COLLECTIONS.map((r) => r.id)).size).toBe(READY_COLLECTIONS.length);
    for (const r of READY_COLLECTIONS) {
      for (const a of r.apps) expect(ids.has(a), `${r.id}: ${a}`).toBe(true);
      expect(r.apps.length).toBeGreaterThan(3);
      for (const l of r.together) for (const a of l.apps) expect(r.apps, `${r.id}: ${l.text}`).toContain(a);
      expect(`${r.name}${r.about}${r.together.map((l) => l.text).join("")}`).not.toMatch(/[—–!]/);
    }
  });
});
