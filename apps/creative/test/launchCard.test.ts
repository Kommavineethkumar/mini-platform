// Launch cards (Labs, src/launchCard.ts): credits from what people did, the board drawn small, the default pitch, the
// strict shape of a kept card and the shelf's order.
import { describe, expect, it } from "vitest";
import {
  coverOf, creditsOf, CREDITS_MAX, defaultPitch, draftOf, faceHue, launchCardLab, launchId, launchOf, launchProblem, launchText,
  leanOf, newSince, shelfOf, withLine, type Launch,
} from "../src/launchCard";
import { boardOf, CARD_APPS, type Entry, type Item } from "../src/model";

const APP = CARD_APPS[0];

const asha = { id: "a", name: "Asha" }, ben = { id: "b", name: "Ben" }, cy = { id: "c", name: "Cy" }, dee = { id: "d", name: "Dee" };
const card = (id: string, text: string, by: { id: string; name: string } | undefined, at: number, lane = "ideas"): Entry<Item> =>
  ({ id, value: { t: "card", text, lane, at, ...(by ? { by } : { fromApp: { app: APP, at } }) } as Item });
const vote = (c: string, by: { id: string; name: string }, at: number): Entry<Item> => ({ id: `v:${c}:${by.id}`, value: { t: "vote", card: c, by, at } });
const react = (c: string, by: { id: string; name: string }, at: number): Entry<Item> => ({ id: `r:${c}:${by.id}:love`, value: { t: "react", card: c, kind: "love", by, at } });

const entries: Entry<Item>[] = [
  card("c1", "Ship on Friday", asha, 1), card("c2", "Ask support first", ben, 2), card("c3", "Make it smaller", ben, 3),
  card("c4", "From Builder", undefined, 4),
  vote("c2", asha, 5), vote("c2", cy, 6), vote("c1", ben, 7), react("c1", dee, 8),
];

describe("the lab switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(launchCardLab(undefined)).toBe(false);
    expect(launchCardLab({ labsLaunchCard: 1 })).toBe(false);
    expect(launchCardLab({ labsLaunchCard: true })).toBe(true);
  });
});

describe("credits", () => {
  it("names everyone who wrote, voted or reacted, the top pick's writer first, with one plain line each", () => {
    expect(creditsOf(entries, "c2")).toEqual([
      { id: "b", name: "Ben", role: "Wrote the top pick" },
      { id: "a", name: "Asha", role: "1 card, 1 vote" },
      { id: "c", name: "Cy", role: "1 vote" },
      { id: "d", name: "Dee", role: "1 reaction" },
    ]);
  });
  it("puts the host first, and credits nobody for an app's card", () => {
    const c = creditsOf(entries, "c2", { id: "h", name: "Hana" });
    expect(c[0]).toEqual({ id: "h", name: "Hana", role: "Hosted" });
    expect(c.map((x) => x.id)).not.toContain(undefined);
  });
  it("says who wrote the most cards only when one person did", () => {
    const more = [...entries, card("c5", "One more", ben, 9)];
    expect(creditsOf(more, null).find((c) => c.id === "b")?.role).toBe("Wrote the most cards");
    const tie = [card("x1", "a", asha, 1), card("x2", "b", asha, 2), card("x3", "c", ben, 3), card("x4", "d", ben, 4)];
    expect(creditsOf(tie, null).map((c) => c.role)).toEqual(["2 cards", "2 cards"]);
  });
  it("ignores votes and reactions on cards that are gone", () => {
    expect(creditsOf([card("c1", "x", asha, 1), vote("gone", cy, 2)], null).map((c) => c.id)).toEqual(["a"]);
  });
  it("gives nobody away beside a card with no name: only who took part, by name", () => {
    const unsigned: Entry<Item> = { id: "x", value: { t: "card", text: "We are too slow", lane: "ideas", anon: true, at: 9 } };
    expect(creditsOf([...entries, unsigned], "c2", ben)).toEqual([
      { id: "b", name: "Ben", role: "Hosted" },
      { id: "a", name: "Asha", role: "Took part" }, { id: "c", name: "Cy", role: "Took part" }, { id: "d", name: "Dee", role: "Took part" },
    ]);
  });
  it("says who made it in one short line", () => {
    expect(withLine([])).toBe("");
    expect(withLine([asha])).toBe("With Asha");
    expect(withLine([asha, ben])).toBe("With Asha and Ben");
    expect(withLine([asha, ben, cy, dee])).toBe("With Asha, Ben and 2 others");
    expect(withLine([asha], 3)).toBe("With Asha and 3 others");
  });
});

describe("the picture", () => {
  it("draws each lane's cards as tiles lit by their votes, with the top pick marked", () => {
    const board = boardOf(entries, "brainstorm", "a");
    const cover = coverOf(board, "c2");
    const ideas = cover.find((l) => l.cards > 0);
    expect(ideas?.tiles).toEqual([{ heat: 2 }, { heat: 3, top: true }, { heat: 0 }, { heat: 0 }]);
  });
});

describe("a draft", () => {
  it("is ready as it is: the top pick as the pitch, credits, picks and counts", () => {
    const d = draftOf({ title: "Launch plan", kind: "brainstorm", entries, me: "a" });
    expect(d.pitch).toBe("Top pick: Ask support first");
    expect(d.picks[0]).toEqual({ text: "Ask support first", votes: 2 });
    expect(d.credits[0]?.id).toBe("b");
    expect(d.cards).toBe(4);
    expect(d.votes).toBe(3);
  });
  it("names no picks, lights no tiles and counts no votes while the votes are hidden", () => {
    const d = draftOf({ title: "Launch plan", kind: "brainstorm", entries, me: "a", hidden: true });
    expect(d.picks).toEqual([]);
    expect(d.votes).toBe(0);
    expect(d.cover.flatMap((l) => l.tiles).every((t) => t.heat === 0 && !t.top)).toBe(true);
    expect(d.credits.find((c) => c.id === "b")?.role).toBe("Wrote the most cards");
  });
  it("falls back to what the session is when nobody voted", () => {
    expect(defaultPitch("review", [], 3)).toBe("Review with 3 cards.");
    expect(defaultPitch("meeting", [], 0)).toBe("Meeting");
  });
  it("caps the names and counts the rest", () => {
    const many = Array.from({ length: CREDITS_MAX + 3 }, (_, i) => card(`k${i}`, "x", { id: `p${i}`, name: `P${i}` }, i));
    const d = draftOf({ title: "Big", kind: "brainstorm", entries: many, me: "p0" });
    expect(d.credits).toHaveLength(CREDITS_MAX);
    expect(d.more).toBe(3);
  });
});

describe("a kept launch", () => {
  const draft = draftOf({ title: "Launch plan", kind: "brainstorm", entries, me: "a" });
  const l: Launch = launchOf({ ...draft, title: "  ", pitch: " Short " }, { session: "s1", kind: "brainstorm", day: 10, by: asha, at: 20 });
  it("is valid under its session's id and nowhere else", () => {
    expect(launchProblem(launchId("s1"), l)).toBeNull();
    expect(launchProblem(launchId("s2"), l)).not.toBeNull();
    expect(launchProblem(launchId("s1"), { ...l, tone: "neon" })).not.toBeNull();
    expect(launchProblem(launchId("s1"), { ...l, credits: [{ id: "x" }] })).not.toBeNull();
    expect(launchProblem(launchId("s1"), { ...l, pitch: "x".repeat(121) })).not.toBeNull();
  });
  it("keeps a title even when the person cleared it, and trims the pitch", () => {
    expect(l.title).toBe("Untitled session");
    expect(l.pitch).toBe("Short");
  });
  it("reads as plain text with picks and credits", () => {
    const text = launchText(l, "1 January 2026");
    expect(text).toContain("# Untitled session");
    expect(text).toContain("1. Ask support first (2 votes)");
    expect(text).toContain("- Ben: Wrote the top pick");
  });
  it("sits on the shelf newest first, and only someone else's newer cards land", () => {
    const older = { ...l, session: "s0", at: 5 }, newer = { ...l, session: "s2", at: 30, by: ben };
    const shelf = shelfOf([{ id: launchId("s0"), value: older }, { id: launchId("s2"), value: newer }, { id: launchId("s1"), value: l }, { id: "junk", value: 3 }]);
    expect(shelf.map((x) => x.session)).toEqual(["s2", "s1", "s0"]);
    expect([...newSince(shelf, 10, "a")]).toEqual(["s2"]);
    expect([...newSince(shelf, null, "a")]).toEqual([]);
  });
});

describe("small looks", () => {
  it("keeps a face's colour and a card's lean the same every time, and small", () => {
    expect(faceHue("asha")).toBe(faceHue("asha"));
    for (const id of ["a", "b", "s-1", "long-session-id"]) {
      expect(faceHue(id)).toBeGreaterThanOrEqual(0);
      expect(faceHue(id)).toBeLessThan(8);
      expect(Math.abs(leanOf(id))).toBeLessThanOrEqual(0.8);
    }
  });
});
