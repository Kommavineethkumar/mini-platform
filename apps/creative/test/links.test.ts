// Idea maps (Labs): which links a board draws, how a link is stored and checked, that a card's delete takes its links
// (so Undo brings them back), the card list behind "Connect to…", the words, and the tidy map layout.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { boardOf, itemProblem, linkId, removalOf, stackId, validEntry, type Entry, type Item } from "../src/model";
import { cleanLabel, linkBetween, linkChoices, linkedTo, linksLab, linksOf, linksText, LINKS_SETTING, linkWords, mapLayout } from "../src/links";
import { stacksOf } from "../src/stacks";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const card = (id: string, lane = "ideas", at = 1): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by: me, at } });
const link = (from: string, to: string, at = 10, extra: { label?: string; by?: typeof me } = {}): Entry<Item> => ({
  id: linkId(from, to), value: { t: "link", from, to, by: extra.by ?? me, at, ...(extra.label ? { label: extra.label } : {}) },
});
const boardIn = (list: Entry<Item>[]) => boardOf(list, "brainstorm", me.id);

describe("idea maps, the switch", () => {
  it("is Creative's own setting, off by default", () => {
    const s = manifest.settings.find((x) => x.key === LINKS_SETTING);
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Idea maps" });
    expect(linksLab({})).toBe(false);
    expect(linksLab({ labsLinks: "on" })).toBe(false);
    expect(linksLab({ labsLinks: true })).toBe(true);
  });
});

describe("a link as it is stored", () => {
  it("joins two different cards, with at most a few words on one line", () => {
    expect(itemProblem({ t: "link", from: "a", to: "b", by: me, at: 1 })).toBeNull();
    expect(itemProblem({ t: "link", from: "a", to: "b", label: "leads to", by: me, at: 1 })).toBeNull();
    expect(itemProblem({ t: "link", from: "a", to: "a", by: me, at: 1 })).toBe("Choose two different cards to connect.");
    expect(itemProblem({ t: "link", from: "a", to: "b", label: "x".repeat(41), by: me, at: 1 })).not.toBeNull();
    expect(itemProblem({ t: "link", from: "a", to: "b", label: "two\nlines", by: me, at: 1 })).not.toBeNull();
    expect(itemProblem({ t: "link", from: "a", to: "b", by: me, at: 1, extra: true })).not.toBeNull();
  });

  it("lives under its pair's id, the same either way round, and that id holds nothing else", () => {
    expect(linkId("a", "b")).toBe(linkId("b", "a"));
    expect(validEntry(linkId("b", "a"), { t: "link", from: "a", to: "b", by: me, at: 1 })).toBeNull();
    expect(validEntry("ln:x:y", { t: "link", from: "a", to: "b", by: me, at: 1 })).not.toBeNull();
    expect(validEntry("c1", { t: "link", from: "a", to: "b", by: me, at: 1 })).not.toBeNull();
    expect(validEntry(linkId("a", "b"), { t: "card", text: "Hi", lane: "ideas", by: me, at: 1 })).not.toBeNull();
  });

  it("goes with a deleted card, so Undo brings the card back with its links", () => {
    const list = [card("a"), card("b"), card("c"), link("a", "b"), link("c", "a"), link("b", "c")];
    const ops = removalOf(list, "a").map((o) => o.id);
    expect(ops).toContain("a");
    expect(ops).toContain(linkId("a", "b"));
    expect(ops).toContain(linkId("a", "c"));
    expect(ops).not.toContain(linkId("b", "c"));
  });
});

describe("the links a board draws", () => {
  it("draws a link only while both cards are there, oldest first", () => {
    const list = [card("a"), card("b"), card("c", "shortlist"), link("a", "c", 20), link("b", "a", 10), link("a", "gone", 5)];
    const links = linksOf(list, boardIn(list));
    expect(links.map((l) => [l.from, l.to])).toEqual([["b", "a"], ["a", "c"]]);
  });

  it("draws a link to a card in a closed stack to the stack's top card, and none inside one stack", () => {
    const list: Entry<Item>[] = [card("a"), card("b"), card("c"), { id: stackId("b"), value: { t: "stack", card: "b", onto: "c", by: me, at: 5 } }, link("a", "b"), link("b", "c")];
    const board = boardIn(list);
    const stacks = stacksOf(list, board);
    const closed = linksOf(list, board, stacks, new Set());
    expect(closed.map((l) => [l.a, l.b])).toEqual([["a", "c"]]);
    expect(closed[0]?.to).toBe("b");
    const open = linksOf(list, board, stacks, new Set(["c"]));
    expect(open.map((l) => [l.a, l.b])).toEqual([["a", "b"], ["b", "c"]]);
  });

  it("knows each card's links and the link between two cards, either way round", () => {
    const list = [card("a"), card("b"), card("c"), link("a", "b", 1, { label: "needs" }), link("c", "b", 2)];
    const links = linksOf(list, boardIn(list));
    expect(linkedTo(links).get("b")?.length).toBe(2);
    expect(linkBetween(links, "b", "a")?.label).toBe("needs");
    expect(linkBetween(links, "a", "c")).toBeUndefined();
  });
});

describe("Connect to…", () => {
  it("offers the cards already linked first, then other lanes, then its own lane", () => {
    const list = [card("a"), card("b"), card("c", "shortlist"), card("d", "shortlist"), link("a", "d")];
    const board = boardIn(list);
    const { linked, others } = linkChoices(board, "a", linksOf(list, board));
    expect(linked.map((c) => c.id)).toEqual(["d"]);
    expect(others.map((c) => c.id)).toEqual(["c", "b"]);
  });
});

describe("the words", () => {
  it("says a link in words, named or not, and gives the board's links for the copied summary", () => {
    const text = (id: string) => `Card ${id}`;
    expect(linkWords({ from: "a", to: "b", label: "leads to" }, text)).toBe("Card a leads to Card b");
    expect(linkWords({ from: "a", to: "b" }, text)).toBe("Card a, connected to Card b");
    expect(cleanLabel("  goes   with\n ")).toBe("goes with");
    const list = [card("a"), card("b"), link("a", "b", 1, { label: "because", by: ben })];
    expect(linksText(linksOf(list, boardIn(list)), text)).toBe("\n## Connections\n\n- Card a → because → Card b\n");
    expect(linksText([], text)).toBe("");
  });
});

describe("the tidy map layout", () => {
  it("lays a chain out left to right, and puts cards with no link aside", () => {
    const m = mapLayout(["a", "b", "c", "x"], [{ a: "a", b: "b" }, { a: "b", b: "c" }]);
    expect([m.spots.get("a")?.col, m.spots.get("b")?.col, m.spots.get("c")?.col]).toEqual([0, 1, 2]);
    expect(m.loose).toEqual(["x"]);
    expect(m.cols).toBe(3);
  });

  it("cuts a loop instead of going round it for ever", () => {
    const m = mapLayout(["a", "b", "c"], [{ a: "a", b: "b" }, { a: "b", b: "c" }, { a: "c", b: "a" }]);
    expect(m.spots.size).toBe(3);
    expect(new Set([...m.spots.values()].map((s) => s.col)).size).toBe(3);
  });

  it("gives each group its own rows, the biggest first, and no two cards one spot", () => {
    const m = mapLayout(["p", "q", "a", "b", "c", "d"], [{ a: "p", b: "q" }, { a: "a", b: "b" }, { a: "a", b: "c" }, { a: "c", b: "d" }]);
    const spots = [...m.spots.entries()];
    expect(new Set(spots.map(([, s]) => `${s.col},${s.row}`)).size).toBe(spots.length);
    expect(Math.max(...["a", "b", "c", "d"].map((id) => m.spots.get(id)?.row ?? 99))).toBeLessThan(Math.min(m.spots.get("p")?.row ?? 0, m.spots.get("q")?.row ?? 0));
  });

  it("is the same for everyone who looks at the same links", () => {
    const links = [{ a: "a", b: "c" }, { a: "b", b: "c" }, { a: "c", b: "d" }];
    expect([...mapLayout(["a", "b", "c", "d"], links).spots]).toEqual([...mapLayout(["a", "b", "c", "d"], [...links].reverse()).spots]);
  });
});

describe("the idea map's drawing", () => {
  it("runs a line out of the right side into the left, or over the tops when it goes back", async () => {
    const { mapCurve, TILE } = await import("../src/IdeaMap");
    const fwd = mapCurve({ x: 0, y: 0 }, { x: 300, y: 0 });
    expect(fwd.d.startsWith(`M${TILE.w} ${TILE.h / 2}`)).toBe(true);
    expect(fwd.end).toEqual({ x: 300, y: TILE.h / 2 });
    const back = mapCurve({ x: 300, y: 0 }, { x: 0, y: 0 });
    expect(back.d.startsWith(`M${300 + TILE.w / 2} 0`)).toBe(true);
    expect(back.mid.y).toBeLessThan(0);
  });

  it("counts what is on the map in words", async () => {
    const { mapCountText } = await import("../src/IdeaMap");
    expect(mapCountText(2, 0, 1)).toBe("2 cards, 1 link");
    expect(mapCountText(1, 3, 2)).toBe("1 card, 2 links, 3 not connected yet");
  });
});

describe("someone else connecting", () => {
  it("reads a peer's shared pull and nothing else", async () => {
    const { pullOf, connectingText } = await import("../src/links");
    expect(pullOf({ link: { from: "a", over: "b", at: 5 } })).toEqual({ from: "a", over: "b", at: 5 });
    expect(pullOf({ link: { from: "a", over: null, at: 5 } })).toEqual({ from: "a", over: null, at: 5 });
    expect(pullOf({ link: { from: "a", over: "a", at: 5 } })).toBeNull();
    expect(pullOf({ link: { from: "", over: null, at: 5 } })).toBeNull();
    expect(pullOf({ link: { from: "a", over: null } })).toBeNull();
    expect(pullOf({ say: {} })).toBeNull();
    expect(pullOf(null)).toBeNull();
    expect(connectingText("Ben")).toBe("Ben is connecting");
  });
});
