// Bring cards from another project (Labs): whose cards may come here, and that a session there shows no more than its own board would.
import { describe, expect, it } from "vitest";
import type { LookAnswer } from "@mini/sdk";
import { bringRows, comingFrom, findPicks, lockedWords, mayCome, mediaWords, pickFrom, stayWords, straysWords } from "../src/bring";
import { listSessions, voteId, type Card, type Entry, type Item } from "../src/model";

const ANA = { id: "u_ana", name: "Ana Ruiz" }, BEN = { id: "u_ben", name: "Ben Okafor" }, NOW = 1_800_000_000_000, MIN = 60_000;
const card = (id: string, text: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text, lane: "ideas", by: BEN, at: NOW - 60 * MIN, ...o } });
const answer = (entries: { id: string; value: unknown }[], o: object = {}) => ({ ok: true, entries, ...o }) as Extract<LookAnswer, { ok: true }>;
const pick = (entries: { id: string; value: unknown }[], o: object = {}, me: string | undefined = ANA.id) => pickFrom(answer(entries, o), "brainstorm", me, NOW);
const texts = (b: ReturnType<typeof pick>) => b?.lanes.flatMap((l) => l.cards.map((c) => c.card.text));

const TEAM = { kind: "project", account: "a", orgId: "acme" } as const, OWN = { kind: "personal" } as const;

describe("which places", () => {
  it("brings a team's cards only into its organisation, and a personal workspace's anywhere", () => {
    const acme = { account: "a", org: "acme", workspace: "w", project: "p" }, home = { workspace: "local:home" };
    expect([mayCome(acme, TEAM), mayCome(home, TEAM), mayCome(home, OWN)]).toEqual([true, true, true]);
    expect([mayCome({ ...acme, org: "beta" }, TEAM), mayCome({ ...acme, account: "b" }, TEAM), mayCome({ account: "a", workspace: "w" }, TEAM), mayCome(acme, OWN)]).toEqual([false, false, false, false]);
    const place = (context: typeof acme) => ({ key: context.org, name: "P", where: "", context, entries: [] });
    const got = comingFrom({ places: [place(acme), place({ ...acme, org: "beta" })], failed: 1, more: 2 }, TEAM);
    expect([got.seen.places.map((p) => p.key), got.seen.failed, got.seen.more, got.stay.map((p) => p.key)]).toEqual([["acme"], 1, 2, ["beta"]]);
    expect([stayWords(TEAM), stayWords(OWN)]).toEqual(["Cards of another organisation stay there.", "Cards of a team stay in its organisation."]);
  });
  it("lists what is on now, then the most recent, then what is still to come", () => {
    const s = (id: string, o: object) => ({ id, value: { title: id, kind: "meeting" as const, by: BEN, at: NOW - 90 * MIN, ...o } });
    expect(bringRows(listSessions([s("old", { at: 1 }), s("next", { starts: NOW + MIN, ends: NOW + 2 * MIN }), s("new", {}), s("live", { starts: NOW - MIN, ends: NOW + MIN })], NOW)).map((r) => r.session)).toEqual(["live", "new", "old", "next"]);
  });
});

describe("pickFrom", () => {
  it("gives words, lanes and labels in the order written, and nothing about who wrote, voted, reacted, answered or took it on", () => {
    const b = pick([
      card("c2", "Second", { lane: "shortlist", label: "risk", at: NOW - 9 * MIN }), card("c1", "First", { at: NOW - 10 * MIN }), card("c0", "Third", { at: NOW - 8 * MIN }),
      ...["x", "y"].map((p) => ({ id: voteId("c0", p), value: { t: "vote", card: "c0", by: { id: p, name: `Voter ${p}` }, at: 1 } })),
      { id: "rules", value: { t: "rules", votes: 3, hidden: true, by: BEN, at: 1 } }, { id: "r:c1:x:agree", value: { t: "react", card: "c1", kind: "agree", by: BEN, at: 1 } },
      { id: "junk", value: { t: "later", text: "From a later version" } }, { id: "odd", value: 5 },
    ]);
    expect(b).toEqual({ cards: 3, media: 0, lanes: [
      { lane: expect.objectContaining({ id: "ideas" }), cards: [{ key: "c0", card: { text: "First", lane: "ideas" } }, { key: "c1", card: { text: "Third", lane: "ideas" } }] },
      { lane: expect.objectContaining({ id: "shortlist" }), cards: [{ key: "c2", card: { text: "Second", lane: "shortlist", label: "risk" } }] },
    ] });
    expect(JSON.stringify(b)).not.toMatch(/Ben|u_ben|Voter|votes|later/);
  });

  it("leaves out others' cards that are face down in a round that is on, and shows them once it is over", () => {
    const round = (ends: number): Entry<Item> => ({ id: "round", value: { t: "round", starts: NOW - 5 * MIN, ends, by: BEN, at: NOW - 5 * MIN } });
    const cards = [card("a", "Before"), card("b", "Ben's secret", { at: NOW - MIN }), card("c", "Mine", { by: ANA, at: NOW - MIN }), card("d", "Nameless secret", { by: undefined, anon: true, at: NOW - MIN })];
    expect(texts(pick([...cards, round(NOW + MIN)]))).toEqual(["Before", "Mine"]);
    expect(texts(pick([...cards, round(NOW - 1)]))).toEqual(["Before", "Ben's secret", "Mine", "Nameless secret"]);
    // In a workspace of one's own, all of it is one's own.
    expect(texts(pickFrom(answer([...cards.slice(0, 2), round(NOW + MIN)]), "brainstorm", undefined, NOW))).toEqual(["Before", "Ben's secret"]);
  });

  it("leaves out what the host hid, what is parked, and what other tables write while the groups are on", () => {
    const g = (id: string, p: typeof ANA) => ({ id, name: id, hue: 1, people: [p] });
    const tables = { t: "breakout", starts: NOW - 5 * MIN, ends: NOW + MIN, groups: [g("g1", ANA), g("g2", BEN)], by: BEN, at: NOW - 5 * MIN };
    expect(texts(pick([card("a", "Seen"), card("b", "Hidden by the host"), { id: "cc:b", value: { t: "calmc", card: "b", by: BEN, at: 1 } }]))).toEqual(["Seen"]);
    expect(texts(pick([card("a", "Seen"), card("b", "In the lot"), { id: "p:b", value: { t: "park", card: "b", by: BEN, at: 1 } }]))).toEqual(["Seen"]);
    expect(texts(pick([card("a", "Mine", { by: ANA, at: NOW - MIN }), card("b", "Other table", { at: NOW - MIN }), { id: "breakout", value: tables }]))).toEqual(["Mine"]);
  });

  it("cannot be opened where the host closed it to them, or where what it hides did not come along", () => {
    const calm = (o: object) => ({ id: "calm", value: { t: "calm", paused: false, lanes: [], join: "here", allowed: [], by: BEN, at: 1, ...o } });
    expect(pick([card("a", "A"), calm({})])).toBeNull();
    expect(texts(pick([card("a", "A"), calm({ allowed: [ANA.id] })]))).toEqual(["A"]);
    expect(pick([card("a", "A"), { id: `cp:${ANA.id}`, value: { t: "calmp", person: ANA, quiet: false, out: true, by: BEN, at: 1 } }])).toBeNull();
    expect(pick([card("a", "A")], { more: 1 })).toBeNull(); // past the bounds: what hides a card may be missing
    for (const id of ["calm", "breakout", "round", "cc:b", "cp:u", "bj:u"]) expect(pick([card("a", "A")], { more: 1, large: [id] }), id).toBeNull();
  });

  it("leaves pictures and files there and counts them, also those too large to come; a link comes with its address", () => {
    const file = { k: "file", name: "plan.pdf", type: "application/pdf", size: 10 } as Card["media"], link = { k: "link", url: "https://example.com/a", host: "example.com" } as Card["media"];
    const b = pick([card("a", "plan.pdf", { media: file }), card("b", "Look", { media: link })], { more: 3, large: ["0b0e-1", "ink:a:u", "o:builder"] });
    expect(texts(b)).toEqual(["Look\nhttps://example.com/a"]);
    expect(b?.media).toBe(2);
    expect([0, 1, 2].map(mediaWords)).toEqual(["", "1 picture or file stays there.", "2 pictures and files stay there."]);
  });
});

it("finds cards by all their words, says where strays go, and when a lane is locked", () => {
  const lanes = pick([card("a", "Bigger search box"), card("b", "Box of names", { lane: "decided" })])?.lanes ?? [];
  expect(findPicks(lanes, " BOX search").flatMap((l) => l.cards.map((c) => c.card.text))).toEqual(["Bigger search box"]);
  expect(findPicks(lanes, " ")).toEqual(lanes);
  expect([straysWords([{ text: "a", lane: "agenda" }], "brainstorm"), straysWords([{ text: "a", lane: "ideas" }], "brainstorm")]).toEqual(["Cards whose lane is not here go to Ideas.", ""]);
  expect(lockedWords([{ text: "a", lane: "agenda" }], "brainstorm", (l) => l === "ideas")).toBe("Ideas is locked here for now, so no cards can go there.");
  expect(lockedWords([{ text: "a", lane: "decided" }], "brainstorm", (l) => l === "ideas")).toBe("");
});
