// The lists Builder keeps beside the apps: board kits, themes and a person's own styles. Two windows, or a window and the Agent, change
// them at once; and one that could not be read a moment ago is not an empty one.
import { describe, expect, it } from "vitest";
import { BUILDER_KITS_KEY, localKitShelf } from "../src/core/kitShelf";
import { listSavedThemes, saveTheme, THEMES_KEY } from "../src/core/themeStore";
import { OWN_KEY, type PlaceHost, readHere, saveHere } from "../src/core/vibe/place";
import { readTheme } from "../src/core/themeMake";

const kit = (id: string, name = id) => ({ v: 1 as const, id, name });
const side = (n: string) => ({ ground: n, ink: "#111111", accent: "#0044cc" });
const theme = (name: string) => readTheme({ name, light: side("#ffffff"), dark: { ground: "#101010", ink: "#f4f4f4", accent: "#88aaff" } })!;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `storage.kv` as the host has it. `between` runs once, after a read and before the write that follows it: the other window. */
function storage(init: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(init));
  const kv = {
    data, fail: false, between: undefined as undefined | (() => Promise<unknown>),
    async get(key: string) {
      if (kv.fail) throw new Error("busy");
      const was = structuredClone(data.get(key));
      const other = kv.between;
      kv.between = undefined;
      await other?.();
      return was;
    },
    async set(key: string, value: unknown) { data.set(key, structuredClone(value)); },
    async compareExchange(key: string, expected: unknown, next: unknown) {
      if (!same(data.get(key), expected)) return false;
      data.set(key, structuredClone(next));
      return true;
    },
  };
  return kv;
}

describe("the board kits kept in Builder", () => {
  it("a kit is not saved or removed over a shelf that could not be read just now", async () => {
    const kv = storage({ [BUILDER_KITS_KEY]: [kit("a"), kit("b")] }), shelf = localKitShelf(kv);
    kv.fail = true;
    await expect(shelf.save(kit("c"), false)).rejects.toThrow();
    await expect(shelf.remove("a")).rejects.toThrow();
    expect(kv.data.get(BUILDER_KITS_KEY)).toEqual([kit("a"), kit("b")]);
  });
  it("a shelf in a shape of a newer Builder is left as it is", async () => {
    const whole = { v: 2, kits: [kit("a")] }, kv = storage({ [BUILDER_KITS_KEY]: whole });
    await expect(localKitShelf(kv).save(kit("c"), false)).rejects.toThrow("could not be read. Nothing was changed");
    expect(kv.data.get(BUILDER_KITS_KEY)).toEqual(whole);
  });
  it("two windows that save a kit at once keep both", async () => {
    const kv = storage({ [BUILDER_KITS_KEY]: [kit("a")] });
    kv.between = () => localKitShelf(kv).save(kit("theirs"), false);
    await localKitShelf(kv).save(kit("mine"), false);
    expect((await localKitShelf(kv).list()).kits.map((k) => k.id).sort()).toEqual(["a", "mine", "theirs"]);
  });
  it("a full shelf says so, and the oldest kit is not dropped for the new one", async () => {
    const all = Array.from({ length: 40 }, (_, i) => kit(`k${i}`)), kv = storage({ [BUILDER_KITS_KEY]: all });
    await expect(localKitShelf(kv).save(kit("new"), false)).rejects.toThrow("Remove one first");
    expect(kv.data.get(BUILDER_KITS_KEY)).toEqual(all);
    await localKitShelf(kv).save(kit("k3", "Changed"), false);
    expect((await localKitShelf(kv).list()).kits).toHaveLength(40);
  });
});

describe("the saved themes", () => {
  it("a theme is not saved over the others when they could not be read just now", async () => {
    const kv = storage();
    await saveTheme(kv, theme("Sea"), "t1", 1);
    const before = structuredClone(kv.data.get(THEMES_KEY));
    kv.fail = true;
    await expect(saveTheme(kv, theme("Sand"), "t2", 2)).rejects.toThrow();
    expect(kv.data.get(THEMES_KEY)).toEqual(before);
  });
  it("one that this Builder cannot read stays beside a new one", async () => {
    const newer = { id: "t9", v: 2, colours: { day: {}, night: {} } }, kv = storage({ [THEMES_KEY]: [newer] });
    await saveTheme(kv, theme("Sand"), "t2", 2);
    expect(kv.data.get(THEMES_KEY)).toContainEqual(newer);
  });
  it("a theme made by the Agent and one made in a second conversation at once are both kept", async () => {
    const kv = storage();
    kv.between = () => saveTheme(kv, theme("Theirs"), "t1", 1);
    await saveTheme(kv, theme("Mine"), "t2", 2);
    expect((await listSavedThemes(kv)).map((t) => t.name).sort()).toEqual(["Mine", "Theirs"]);
  });
});

describe("a person's own styles", () => {
  it("are not wiped by a change of the check when they could not be read just now", async () => {
    const own = { styles: { items: [{ id: "house", name: "House", look: "studio", rules: [] }] }, defaultStyle: "house" }, kv = storage({ [OWN_KEY]: own });
    kv.fail = true;
    await expect(saveHere({ kv } as unknown as PlaceHost, "own", { check: { mode: "maker" } })).rejects.toThrow();
    expect(kv.data.get(OWN_KEY)).toEqual(own);
    // Shown as an empty list that can be changed, the next change would be saved without them.
    expect(await readHere({ kv, where: () => null } as unknown as PlaceHost)).toMatchObject({ levels: [], unread: true });
  });
  it("two windows that change two parts at once keep both", async () => {
    const kv = storage({ [OWN_KEY]: { defaultStyle: "a" } }), host = { kv } as unknown as PlaceHost;
    kv.between = () => saveHere(host, "own", { first: "b" });
    await saveHere(host, "own", { check: { mode: "maker" } });
    expect(kv.data.get(OWN_KEY)).toMatchObject({ defaultStyle: "b", vibeCheck: { mode: "maker" } });
  });
});
