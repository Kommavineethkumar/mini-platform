// Where a person's own packs are kept (state/themePack.ts): format 2 packs live under a key a shell from before format 2
// never reads, so that shell's rewrite of its own key cannot erase them, and format 1 packs stay where they were.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USER_PACKS_LS, USER_PACKS_MAX, USER_PACKS_V2_LS, addUserPack, dropUserPack, packById, packKept, reloadThemePacksForTests, userPacks } from "./themePack";

const here = dirname(fileURLToPath(import.meta.url));
const mistFile = (): { kind: string; theme: Record<string, unknown> } => JSON.parse(readFileSync(join(here, "../themes/mist/theme.json"), "utf8"));
const nightFile = (): { kind: string; theme: Record<string, unknown> } => JSON.parse(readFileSync(join(here, "../themes/night/theme.json"), "utf8"));
/** A copy of a built-in's file under a new id. */
const copy = (file: { kind: string; theme: Record<string, unknown> }, id: string) => { file.theme.id = id; file.theme.name = id; return file; };

/** The keys a shell from before format 2 accepts in a theme file (origin/main's parseThemePack). */
const OLD_KEYS = ["id", "name", "material", "radius", "layout", "frame", "frameOptions", "style", "backdrop", "tokens", "wipe", "welcome"];
/** What that shell does on an add or a drop: reads its key keeping what it accepts, and writes that back. */
function oldShellSavesItsKey(mem: Map<string, string>): unknown[] {
  const v: unknown = JSON.parse(mem.get(USER_PACKS_LS) ?? "[]");
  const kept = (Array.isArray(v) ? v : []).filter((f: { theme?: Record<string, unknown> }) => Object.keys(f.theme ?? {}).every((k) => OLD_KEYS.includes(k)));
  mem.set(USER_PACKS_LS, JSON.stringify(kept));
  return kept;
}

describe("where a person's own packs are stored", () => {
  let mem: Map<string, string>;
  beforeEach(() => {
    mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    reloadThemePacksForTests();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    reloadThemePacksForTests();
  });

  const ids = (key: string): string[] => (JSON.parse(mem.get(key) ?? "[]") as { theme: { id: string } }[]).map((f) => f.theme.id);

  it("starts from Mist: the file is format 2, so the test below means something", () => {
    expect(mistFile().theme.format).toBe(2);
  });

  it("keeps a format 2 pack under its own key and a format 1 pack under the old one", () => {
    expect(addUserPack(copy(mistFile(), "mist-own")).ok).toBe(true);
    expect(addUserPack(copy(nightFile(), "night-own")).ok).toBe(true);
    expect(ids(USER_PACKS_V2_LS)).toEqual(["mist-own"]);
    expect(ids(USER_PACKS_LS)).toEqual(["night-own"]);
  });

  it("an older shell's rewrite of its own key leaves the format 2 pack, and it is there when this shell comes back", () => {
    addUserPack(copy(mistFile(), "mist-own"));
    addUserPack(copy(nightFile(), "night-own"));
    const v2Before = mem.get(USER_PACKS_V2_LS);
    // The older shell reads what it can, and an add or a drop writes its key again.
    const kept = oldShellSavesItsKey(mem);
    expect(kept).toHaveLength(1);
    // It never sees a format 2 file in the key it reads, and the key it does not read is untouched.
    expect(mem.get(USER_PACKS_LS)).not.toMatch(/"format"|"scales"|"components"/);
    expect(mem.get(USER_PACKS_V2_LS)).toBe(v2Before);
    reloadThemePacksForTests();
    expect(packById("mist-own")?.format).toBe(2);
    expect(packById("night-own")?.format).toBe(1);
    expect(userPacks.value.map((p) => p.id)).toEqual(["night-own", "mist-own"]);
  });

  /** What another window of Mini, which adds a pack from what is stored, leaves behind. */
  const otherWindowAdds = (key: string, file: unknown) => mem.set(key, JSON.stringify([...(JSON.parse(mem.get(key) ?? "[]") as unknown[]), file]));

  it("a pack added in another window stays when this one adds or takes out its own", () => {
    addUserPack(copy(nightFile(), "mine"));
    otherWindowAdds(USER_PACKS_LS, copy(nightFile(), "theirs"));
    expect(addUserPack(copy(mistFile(), "second")).ok).toBe(true);
    expect([ids(USER_PACKS_LS), ids(USER_PACKS_V2_LS)]).toEqual([["mine", "theirs"], ["second"]]);
    otherWindowAdds(USER_PACKS_V2_LS, copy(mistFile(), "theirs-two"));
    expect(dropUserPack("mine")).toBe(true);
    expect([ids(USER_PACKS_LS), ids(USER_PACKS_V2_LS)]).toEqual([["theirs"], ["second", "theirs-two"]]);
    expect(userPacks.value.map((p) => p.id)).toEqual(["theirs", "second", "theirs-two"]);
  });

  it("a pack made for a newer Mini stays where it is kept while others come and go", () => {
    const newer = { kind: "pack", theme: { ...mistFile().theme, id: "later", name: "Later", format: 9 } };
    mem.set(USER_PACKS_V2_LS, JSON.stringify([newer]));
    reloadThemePacksForTests();
    expect(userPacks.value).toEqual([]);
    addUserPack(copy(mistFile(), "mine"));
    dropUserPack("mine");
    expect(JSON.parse(mem.get(USER_PACKS_V2_LS) ?? "[]")).toEqual([newer]);
  });

  it("a list cut short by a crash is copied aside before the next pack is saved over it", () => {
    addUserPack(copy(nightFile(), "mine"));
    const cut = mem.get(USER_PACKS_LS)!.slice(0, -20);
    mem.set(USER_PACKS_LS, cut);
    reloadThemePacksForTests();
    addUserPack(copy(nightFile(), "next"));
    expect(ids(USER_PACKS_LS)).toEqual(["next"]);
    expect([...mem].filter(([k]) => k.startsWith("mini.damaged.")).map(([, v]) => v)).toEqual([cut]);
  });

  it("with no room, a pack is in this window only and says so, and is kept once there is room", () => {
    addUserPack(copy(nightFile(), "mine"));
    const full = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(addUserPack(copy(nightFile(), "late")).ok).toBe(true);
    expect([packKept("mine"), packKept("late"), userPacks.value.map((p) => p.id)]).toEqual([true, false, ["mine", "late"]]);
    full.mockRestore();
    addUserPack(copy(nightFile(), "third"));
    expect([packKept("late"), ids(USER_PACKS_LS)]).toEqual([true, ["mine", "late", "third"]]);
  });

  it("drops a format 2 pack from its key, and removes the key with the last one", () => {
    addUserPack(copy(mistFile(), "mist-own"));
    addUserPack(copy(mistFile(), "mist-two"));
    expect(dropUserPack("mist-own")).toBe(true);
    expect(ids(USER_PACKS_V2_LS)).toEqual(["mist-two"]);
    expect(dropUserPack("mist-two")).toBe(true);
    expect(mem.has(USER_PACKS_V2_LS)).toBe(false);
  });

  it("changes nothing for format 1 packs already stored: they load from the old key and are written back there", () => {
    mem.set(USER_PACKS_LS, JSON.stringify([copy(nightFile(), "kept")]));
    reloadThemePacksForTests();
    expect(packById("kept")?.format).toBe(1);
    expect(addUserPack(copy(nightFile(), "later")).ok).toBe(true);
    expect(ids(USER_PACKS_LS)).toEqual(["kept", "later"]);
    expect(mem.has(USER_PACKS_V2_LS)).toBe(false);
  });

  it("reads a format 2 pack saved in the old key (before they had their own) and moves it at the next save", () => {
    mem.set(USER_PACKS_LS, JSON.stringify([copy(mistFile(), "early"), copy(nightFile(), "kept")]));
    reloadThemePacksForTests();
    expect(packById("early")?.format).toBe(2);
    expect(addUserPack(copy(nightFile(), "later")).ok).toBe(true);
    expect(ids(USER_PACKS_V2_LS)).toEqual(["early"]);
    expect(ids(USER_PACKS_LS)).toEqual(["kept", "later"]);
  });

  it("keeps the format 2 packs when an older shell has filled its own key to the cap, and still refuses an add", () => {
    addUserPack(copy(mistFile(), "mist-own"));
    addUserPack(copy(mistFile(), "mist-two"));
    // The older shell counts only its own key, so it can fill it while the format 2 key already holds two.
    mem.set(USER_PACKS_LS, JSON.stringify(Array.from({ length: USER_PACKS_MAX }, (_, i) => copy(nightFile(), `night-${i}`))));
    reloadThemePacksForTests();
    expect(userPacks.value).toHaveLength(USER_PACKS_MAX + 2);
    expect(packById("mist-own")?.format).toBe(2);
    expect(packById("mist-two")?.format).toBe(2);
    // A save (here a drop) writes both keys from what was read: nothing read may be missing from it.
    expect(dropUserPack("night-0")).toBe(true);
    expect(ids(USER_PACKS_V2_LS)).toEqual(["mist-own", "mist-two"]);
    expect(ids(USER_PACKS_LS)).toHaveLength(USER_PACKS_MAX - 1);
    // Over the cap, the list cannot grow.
    expect(addUserPack(copy(nightFile(), "one-more")).ok).toBe(false);
    expect(packById("one-more")).toBeNull();
  });

  it("takes the format 2 key's copy when an id is in both, and ignores a format 1 file placed in the format 2 key", () => {
    const old = copy(mistFile(), "twice");
    old.theme.name = "Old copy";
    const fresh = copy(mistFile(), "twice");
    fresh.theme.name = "Fresh copy";
    mem.set(USER_PACKS_LS, JSON.stringify([old]));
    mem.set(USER_PACKS_V2_LS, JSON.stringify([fresh, copy(nightFile(), "stray")]));
    reloadThemePacksForTests();
    expect(packById("twice")?.name).toBe("Fresh copy");
    expect(userPacks.value.map((p) => p.id)).toEqual(["twice"]);
    expect(packById("stray")).toBeNull();
  });
});
