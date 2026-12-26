import { afterEach, describe, expect, it } from "vitest";
import { item, rest, team } from "./team";

let t = team();
afterEach(() => { t.end(); t = team(); });
const none = () => false;
const words = (p: ReturnType<typeof t.person>, of = "i1") => p.versions(of).map((v) => `${v.before ? "before " : ""}${v.by.name}: ${v.value.words}`);

describe("the versions of a shared item", () => {
  it("opens nothing until something changes or is asked for", async () => {
    const asha = t.person("Asha");
    asha.edited("i1", item("a"), item("a"));
    await asha.settle();
    expect(t.state.opened).toBe(0);
    expect(asha.state).toBe("closed");
  });

  it("keeps what an edit took away, and one version for one sitting", async () => {
    const asha = t.person("Asha");
    asha.edited("i1", item("one"), item("one t"));
    asha.edited("i1", item("one t"), item("one two"));
    await asha.settle();
    asha.edited("i1", item("one two"), item("one two three"));
    await asha.settle();
    expect(words(asha)).toEqual(["before Asha: one", "Asha: one two three"]);
  });

  it("writes by itself once typing rests", async () => {
    const asha = t.person("Asha");
    asha.edited("i1", undefined, item("new"));
    await rest();
    expect(words(asha)).toEqual(["Asha: new"]);
  });

  it("says whose each version is, and takes the one before from a version that is there", async () => {
    const asha = t.person("Asha"), ben = t.person("Ben");
    asha.edited("i1", undefined, item("Asha wrote this"));
    await asha.settle();
    await ben.open();
    ben.edited("i1", item("Asha wrote this"), item("Ben wrote over it"));
    await ben.settle(); await asha.open(); await rest(5);
    expect(words(asha)).toEqual(["Asha: Asha wrote this", "Ben: Ben wrote over it"]);
    expect(asha.versions("i1").map((v) => v.mine)).toEqual([true, false]);
  });

  it("starts another version after a pause, and after a turn of somebody else's", async () => {
    let now = 1_000_000;
    const asha = t.person("Asha", "member", {}, () => now);
    asha.edited("i1", undefined, item("a")); await asha.settle();
    now += 11 * 60_000;
    asha.edited("i1", item("a"), item("a b")); await asha.settle();
    now += 6 * 60_000;
    // Ben added c meanwhile and Asha takes it out: a version still has it.
    asha.edited("i1", item("a b c"), item("a b")); await asha.settle();
    expect(words(asha)).toEqual(["Asha: a", "Asha: a b", "before Asha: a b c", "Asha: a b"]);
  });

  it("after mark, the next edit does not write over what was there", async () => {
    const asha = t.person("Asha");
    asha.edited("i1", undefined, item("typed just now"));
    await asha.mark("i1");
    asha.edited("i1", item("typed just now"), item("an old version"));
    await asha.settle();
    expect(words(asha)).toEqual(["Asha: typed just now", "Asha: an old version"]);
  });

  it("does not show a version that says it is somebody else's", async () => {
    t.portal.set("v.aaaaaaaaaaaa", { v: 1, kind: "edit", of: "i1", value: item("not Asha"), by: { id: "usr_asha", name: "Asha" }, at: 1 });
    const ben = t.person("Ben");
    await ben.open();
    expect(ben.versions("i1")).toEqual([]);
  });

  it("lets the oldest go over the limit of an item, and over the room's", async () => {
    let now = 1_000_000;
    const asha = t.person("Asha", "member", { versions: 3, entries: 5 }, () => now);
    for (let i = 0; i < 6; i++) { asha.edited("i1", i ? item(`v${i - 1}`) : undefined, item(`v${i}`)); await asha.settle(); now += 11 * 60_000; }
    expect(words(asha)).toEqual(["Asha: v3", "Asha: v4", "Asha: v5"]);
    for (let i = 0; i < 4; i++) { asha.edited(`x${i}`, undefined, item("x", `x${i}`)); await asha.settle(); now += 11 * 60_000; }
    expect(t.live()).toHaveLength(5);
    expect(words(asha)).toEqual(["Asha: v5"]);
  });

  it("a viewer reads and never writes, and an edit is never held up by a past that can't be read", async () => {
    const vic = t.person("Vic", "viewer");
    await vic.open();
    expect(vic.canWrite).toBe(false);
    vic.edited("i1", item("a"), item("b")); await vic.settle();
    expect(t.live()).toEqual([]);
  });

  it("hands over what waits when it is closed", async () => {
    const asha = t.person("Asha", "member", { restMs: 60_000 });
    await asha.open();
    asha.edited("i1", undefined, item("last words"));
    asha.close(); await rest();
    expect(t.live().map((v) => v.value.words)).toEqual(["last words"]);
  });
});

describe("a shared item somebody deleted", () => {
  it("is there for the whole team, once, and goes when it is back", async () => {
    const asha = t.person("Asha"), ben = t.person("Ben");
    await ben.keep("i1", item("ours")); await asha.open();
    expect(asha.deleted(none).map((g) => [g.by.name, g.value.words, g.mine])).toEqual([["Ben", "ours", false]]);
    expect(asha.deleted((of) => of === "i1")).toEqual([]);
    await asha.back("i1"); await rest(5);
    expect(ben.deleted(none)).toEqual([]);
  });

  it("shows only the newest delete of an item, for thirty days", async () => {
    let now = Date.now();
    const asha = t.person("Asha", "member", {}, () => now);
    await asha.keep("i1", item("first")); await asha.keep("i1", item("second"));
    expect(asha.deleted(none).map((g) => g.value.words)).toEqual(["second"]);
    now += 31 * 86_400_000;
    expect(asha.deleted(none)).toEqual([]);
  });

  it("is refused when no copy can be kept, so the app deletes nothing", async () => {
    const vic = t.person("Vic", "viewer");
    await expect(vic.keep("i1", item("x"))).rejects.toThrow("nothing was deleted");
    const asha = t.person("Asha");
    expect(asha.fits("i1", item("x".repeat(70_000)))).toBe(false);
    await expect(asha.keep("i1", item("x".repeat(70_000)))).rejects.toThrow("nothing was deleted");
  });

  it("forget removes every version and the deleted copy, for everyone", async () => {
    const asha = t.person("Asha"), ben = t.person("Ben");
    asha.edited("i1", undefined, item("secret")); asha.edited("i2", undefined, item("stays", "i2")); await asha.settle();
    await asha.keep("i1", item("secret"));
    await ben.open(); await ben.forget("i1"); await rest(5);
    expect(t.live().map((v) => v.of)).toEqual(["i2"]);
    expect(words(asha)).toEqual([]);
  });

  it("empty removes everything kept, for everyone", async () => {
    const asha = t.person("Asha"), ben = t.person("Ben");
    await asha.keep("i1", item("one")); await asha.keep("i2", item("two", "i2"));
    await ben.open(); await ben.empty(); await rest(5);
    expect(t.live()).toEqual([]);
    expect(asha.deleted(none)).toEqual([]);
  });
});
