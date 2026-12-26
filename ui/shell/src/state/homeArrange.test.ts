// "Arrange Home", the rules: what is saved is only what was changed, what is not understood is kept, and a new part finds its place.
import { describe, expect, it } from "vitest";
import { appsInOrder, appsShown, ARRANGE_VERSION, asSetUp, blocksOf, dropGone, isArranged, moved, movePart, orderFirst, orderParts, readFile, recordOf, setAppsShow, setCover, setFirstApps, setTall, showPart, viewOf, wholeOrder, withRecord, type ArrangeRecord } from "./homeArrange";
import { HOME_COVERS } from "./homeCovers";
import { DEFAULT_ORDER, HOME_PARTS } from "./homeParts";

const NONE: ArrangeRecord = {};

describe("the list of parts", () => {
  it("has a name and a line for each, and no id twice", () => {
    expect(new Set(DEFAULT_ORDER).size).toBe(HOME_PARTS.length);
    for (const p of HOME_PARTS) { expect(p.name).toBeTruthy(); expect(p.line).toMatch(/\.$/); }
    expect(new Set(HOME_COVERS.map((c) => c.id)).size).toBe(8);
  });
});

describe("reading", () => {
  it("is the page as Mini sets it up when nothing, or nonsense, is saved", () => {
    for (const bad of [undefined, null, 3, "x", [], { ws: 7 }, { ws: { order: 5, hidden: {}, cover: 9, apps: [], coverSize: 1 } }]) {
      const v = viewOf(recordOf(readFile(bad), "ws"));
      expect(v).toEqual({ order: DEFAULT_ORDER, hidden: new Set(), cover: null, tall: false, apps: "few", first: [], locked: false });
    }
    expect(recordOf(readFile({}), "constructor")).toEqual({});
  });

  it("puts a part that is new since after the one it follows by default, wherever that stands now", () => {
    const saved = DEFAULT_ORDER.filter((id) => id !== "goals" && id !== "ideas"), looksLast = [...saved.filter((id) => id !== "looks"), "looks"];
    expect(wholeOrder(looksLast)).toEqual(["ideas", ...looksLast, "goals"]);
  });

  it("keeps ids, covers and fields of a newer Mini through a change, and shows none of them", () => {
    const r: ArrangeRecord = { order: ["future", ...DEFAULT_ORDER], hidden: ["later"], cover: "aurora", sound: { on: true }, apps: { shape: "round" } };
    expect(viewOf(r).order).toEqual(DEFAULT_ORDER);
    expect(viewOf(r).cover).toBeNull();
    const next = setAppsShow(showPart(movePart(r, ["now", "team"], "team", -1), "recent", false), "two");
    expect(next).toMatchObject({ hidden: ["later", "recent"], cover: "aurora", sound: { on: true }, apps: { shape: "round", show: "two" } });
    expect((next.order as string[])[0]).toBe("future");
  });

  it("marks a record of a newer format as not to be changed", () => {
    expect(viewOf({ v: ARRANGE_VERSION + 1, hidden: ["recent"] })).toMatchObject({ locked: true, hidden: new Set(["recent"]) });
  });
});

describe("changing", () => {
  it("never hides what waits on the person, even when it is saved as hidden", () => {
    expect(showPart(NONE, "now", false)).toBe(NONE);
    expect(viewOf({ hidden: ["now", "team"] }).hidden).toEqual(new Set(["team"]));
  });

  it("moves among what is listed, and leaves the place of what is not", () => {
    const listed = ["now", "recent", "apps"];
    const v = viewOf(orderParts(NONE, ["recent", "now", "apps"]));
    expect(v.order.filter((id) => listed.includes(id))).toEqual(["recent", "now", "apps"]);
    expect(v.order.indexOf("team")).toBe(DEFAULT_ORDER.indexOf("team"));
    expect(moved(listed, "now", -1)).toEqual(listed);
  });

  it("saves nothing for a page that is back as it was", () => {
    let r = setFirstApps(setAppsShow(setTall(setCover(showPart(movePart(NONE, ["now", "recent"], "recent", -1), "apps", false), "waves"), true), "all"), ["a", "b", "a"]);
    expect(isArranged(r)).toBe(true);
    r = setFirstApps(setAppsShow(setTall(setCover(showPart(movePart(r, ["recent", "now"], "recent", 1), "apps", true), null), false), "few"), []);
    expect(r).toEqual({});
    expect(withRecord({ ws: { v: 1 }, other: { v: 1, cover: "hills" } }, "ws", r, "acc")).toEqual({ other: { v: 1, cover: "hills" } });
    expect(asSetUp({ v: 1, order: ["apps"], cover: "hills", sound: 1 })).toEqual({ v: 1, sound: 1 });
    expect(asSetUp(NONE)).toBe(NONE);
  });

  it("orders the first apps, and one that is not here now keeps its place", () => {
    expect(viewOf(orderFirst(setFirstApps(NONE, ["a", "gone", "b"]), ["b", "a"])).first).toEqual(["b", "gone", "a"]);
    expect(appsInOrder([{ id: "a" }, { id: "b" }, { id: "c" }], ["c", "gone", "b"]).map((a) => a.id)).toEqual(["c", "b", "a"]);
  });

  it("forgets the page of an account that was signed out, and of no other", () => {
    const file = { mine: { v: 1, cover: "hills" }, theirs: { v: 1, account: "acc", cover: "waves" } };
    expect(dropGone(file, [])).toEqual({ mine: file.mine });
    expect(dropGone({ mine: file.mine }, [])).toEqual({ mine: file.mine });
  });
});

describe("how the page stands", () => {
  const of = (r: ArrangeRecord) => blocksOf(viewOf(r));
  it("is today's page when nothing is arranged", () => {
    const [ideas, next, across, lists, apps] = of(NONE);
    expect([ideas, next, across, apps].map((b) => b?.kind === "wide" && b.id)).toEqual(["ideas", "next", "across", "apps"]);
    expect(lists).toEqual({ kind: "lists", left: ["kept", "now", "team", "polls", "looks", "goals", "projects", "shelf", "today"], right: ["recent"] });
  });

  it("turns at Pick up: what follows it stands under it, and first it is the left column", () => {
    expect(of(orderParts(NONE, ["recent", "goals"]))[3]).toMatchObject({ left: ["kept", "now", "team", "polls", "looks"], right: ["recent", "projects", "shelf", "today", "goals"] });
    const first = orderParts(NONE, ["recent", ...DEFAULT_ORDER.filter((id) => id !== "recent")]);
    expect(of(first)[0]).toMatchObject({ kind: "lists", left: ["recent"], right: [] });
    expect(of(showPart(showPart(showPart(first, "ideas", false), "next", false), "across", false))[0]).toMatchObject({ left: ["recent"], right: ["kept", "now", "team", "polls", "looks", "goals", "projects", "shelf", "today"] });
  });

  it("counts whole rows of apps with Library at the end, and eight until the page was measured", () => {
    expect([appsShown("few", 14, 8), appsShown("one", 9, 8), appsShown("two", 9, 8), appsShown("one", 0, 8), appsShown("all", 5, 8)]).toEqual([8, 8, 17, 8, Number.POSITIVE_INFINITY]);
  });
});
