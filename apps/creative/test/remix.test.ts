// Remix (Labs; remix.ts): what comes along, who stays credited, and the family a session belongs to.
import { describe, expect, it } from "vitest";
import { boardOf, isRemixFrom, listSessions, REMIX_MAKERS, sessionProblem, validItem, type Entry, type Item, type RemixFrom, type SessionInfo } from "../src/model";
import {
  type Family, cardsToCarry, carryChoices, creditText, familyOf, freshRemix, makersOf, pathUp, remixCards, remixesOf, remixFrom, remixLab, remixTitle, writtenCards,
} from "../src/remix";

const asha = { id: "asha", name: "Asha" };
const ben = { id: "ben", name: "Ben" };
const chen = { id: "chen", name: "Chen" };
const card = (id: string, text: string, lane: string, by: typeof asha, at: number, label?: "idea" | "risk"): Entry<Item> =>
  ({ id, value: { t: "card", text, lane, by, at, ...(label ? { label } : {}) } });
const vote = (cardId: string, by: typeof asha, at: number): Entry<Item> => ({ id: `v:${cardId}:${by.id}`, value: { t: "vote", card: cardId, by, at } });
const appCard: Entry<Item> = { id: "a1", value: { t: "card", text: "What changed in Builder", lane: "ideas", at: 5, fromApp: { app: "builder", at: 5 } } as never };

const entries: Entry<Item>[] = [
  card("c1", "Picnic", "ideas", asha, 1, "idea"),
  card("c2", "Boat", "ideas", ben, 2),
  card("c3", "Hike", "shortlist", asha, 3),
  card("c4", "Museum", "decided", chen, 4, "risk"),
  vote("c3", ben, 10),
  appCard,
];
const board = boardOf(entries, "brainstorm", "me");

describe("what comes along", () => {
  it("takes only cards a person wrote, lane by lane", () => {
    expect(writtenCards(board).map((v) => v.id)).toEqual(["c1", "c2", "c3", "c4"]);
  });
  it("offers the voted cards only while votes show and some but not all have them", () => {
    expect(carryChoices(board, true)).toEqual(["all", "liked", "none"]);
    expect(carryChoices(board, false)).toEqual(["all", "none"]);
    expect(carryChoices(boardOf([], "brainstorm", "me"), true)).toEqual(["none"]);
    expect(cardsToCarry(board, "liked").map((v) => v.id)).toEqual(["c3"]);
    expect(cardsToCarry(board, "none")).toEqual([]);
  });
  it("credits makers by how many cards they wrote", () => {
    expect(makersOf(board).map((p) => p.id)).toEqual(["asha", "ben", "chen"]);
  });
  it("copies words, labels and writers under new ids, keeping lanes for the same kind", () => {
    let n = 0;
    const same = remixCards(cardsToCarry(board, "all"), "brainstorm", "brainstorm", () => `n${++n}`);
    expect(same.map((c) => [c.id, c.card.lane, c.card.by?.id, c.card.label])).toEqual([
      ["n1", "ideas", "asha", "idea"], ["n2", "ideas", "ben", undefined], ["n3", "shortlist", "asha", undefined], ["n4", "decided", "chen", "risk"],
    ]);
    const other = remixCards(cardsToCarry(board, "all"), "brainstorm", "build", () => "x");
    expect(new Set(other.map((c) => c.card.lane))).toEqual(new Set(["todo"]));
  });
  it("takes pictures and links along, and the cards written while names were off, still without a name", () => {
    const media = { k: "link", url: "https://example.com/plan", host: "example.com" } as const;
    const views = boardOf([
      { id: "m", value: { t: "card", text: "The plan", lane: "ideas", by: asha, at: 1, media } }, { id: "q", value: { t: "card", text: "Less noise", lane: "ideas", at: 2, anon: true } }, appCard,
    ], "brainstorm", "asha", true);
    const made = remixCards(cardsToCarry(views, "all"), "brainstorm", "brainstorm", () => "n").map((c) => c.card);
    expect(made).toEqual([
      { t: "card", text: "The plan", lane: "ideas", by: asha, at: 1, media }, { t: "card", text: "Less noise", lane: "ideas", at: 2, anon: true },
    ]);
    for (const c of made) expect(validItem("n", c)).toBeNull();
    expect(makersOf(views)).toEqual([asha]);
  });
  it("keeps a short credit line that the list accepts", () => {
    const from = remixFrom({ session: "s1", title: "Offsite", kind: "brainstorm" }, board, 4);
    expect(from).toEqual({ session: "s1", title: "Offsite", kind: "brainstorm", makers: [asha, ben, chen], people: 3, cards: 4 });
    expect(isRemixFrom(from)).toBe(true);
    expect(sessionProblem({ title: "Remix of Offsite", kind: "build", by: ben, at: 1, from })).toBeNull();
    expect(sessionProblem({ title: "Remix", kind: "build", by: ben, at: 1, from: { ...from, session: "Not An Id" } })).not.toBeNull();
    expect(isRemixFrom({ ...from, makers: Array.from({ length: REMIX_MAKERS + 1 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })) })).toBe(false);
    expect(isRemixFrom({ ...from, people: 1 })).toBe(false);
  });
  it("names the makers in a short phrase", () => {
    expect(creditText([asha], 1)).toBe("Asha");
    expect(creditText([asha, ben], 2)).toBe("Asha and Ben");
    expect(creditText([asha, ben, chen], 3, "ben")).toBe("Asha, you and Chen");
    expect(creditText([asha, ben, chen], 5)).toBe("Asha, Ben and 3 others");
    expect(creditText([asha, ben], 3)).toBe("Asha, Ben and 1 other");
  });
  it("offers one Remix of prefix, however deep the family", () => {
    expect(remixTitle("Offsite")).toBe("Remix of Offsite");
    expect(remixTitle("Remix of Offsite")).toBe("Remix of Offsite");
  });
  it("is off unless switched on", () => {
    expect(remixLab(undefined)).toBe(false);
    expect(remixLab({ labsRemix: "yes" })).toBe(false);
    expect(remixLab({ labsRemix: true })).toBe(true);
  });
});

describe("the family", () => {
  const credit = (session: string, title: string, cards = 2): RemixFrom => ({ session, title, kind: "brainstorm", makers: [asha], people: 1, cards });
  const s = (id: string, title: string, at: number, by = asha, from?: RemixFrom): Entry<SessionInfo> => ({ id, value: { title, kind: "brainstorm", by, at, ...(from ? { from } : {}) } });
  const list = [
    s("root", "Offsite", 1),
    s("a", "Remix of Offsite", 2, ben, credit("root", "Offsite")),
    s("b", "Offsite, cheaper", 3, chen, credit("root", "Offsite", 1)),
    s("a1", "Remix of Offsite", 4, chen, credit("a", "Remix of Offsite")),
    s("lone", "Alone", 5),
  ];

  it("keeps the credit line on the listed row", () => {
    const rows = listSessions(list, 10).earlier;
    expect(rows.find((r) => r.session === "a")?.from?.session).toBe("root");
    expect(rows.find((r) => r.session === "root")?.from).toBeUndefined();
  });
  it("lists a session's own remixes oldest first", () => {
    expect(remixesOf(list, "root").map((r) => r.id)).toEqual(["a", "b"]);
  });
  it("draws from the first session down, parents over their children", () => {
    const f = familyOf(list, "a1") as Family;
    expect(f.root).toBe("root");
    const at = new Map(f.nodes.map((n) => [n.id, n]));
    expect(at.get("root")?.depth).toBe(0);
    expect(at.get("a1")?.depth).toBe(2);
    expect(at.get("a1")?.carried).toBe(2);
    expect(f.width).toBe(2);
    expect(at.get("a")?.x).toBe(at.get("a1")?.x);
    expect(at.get("root")?.x).toBe(((at.get("a")?.x ?? 0) + (at.get("b")?.x ?? 0)) / 2);
    expect(pathUp(f, "a1")).toEqual(["a1", "a", "root"]);
  });
  it("has no family for a session never remixed", () => {
    expect(familyOf(list, "lone")).toBeNull();
  });
  it("keeps a gone source as a ghost, named from the credit line", () => {
    const f = familyOf([s("child", "Remix of Gone", 2, ben, credit("gone", "Gone"))], "child") as Family;
    const ghost = f.nodes.find((n) => n.id === "gone");
    expect(ghost?.listed).toBe(false);
    expect(ghost?.title).toBe("Gone");
  });
  it("stops at a loop someone wrote by hand", () => {
    const loop = [s("p", "P", 1, asha, credit("q", "Q")), s("q", "Q", 2, asha, credit("p", "P"))];
    expect(familyOf(loop, "p")).not.toBeNull();
  });
  it("caps a big family and keeps the path to the focus", () => {
    const big = [s("root", "Root", 1), ...Array.from({ length: 60 }, (_, i) => s(`k${i}`, `Kid ${i}`, 10 + i, ben, credit("root", "Root")))];
    const f = familyOf(big, "k59", 10) as Family;
    expect(f.nodes.length).toBeLessThanOrEqual(11);
    expect(f.nodes.some((n) => n.id === "k59")).toBe(true);
    expect(f.more).toBeGreaterThan(0);
  });
  it("tells of a fresh remix by someone else, not by me", () => {
    expect(freshRemix(list, "root", "asha", 3 + 1000)?.id).toBe("b");
    expect(freshRemix(list, "root", "chen", 3 + 1000)?.id).toBe("a");
    expect(freshRemix(list, "root", "asha", 3 + 10 * 60_000)).toBeNull();
  });
});
