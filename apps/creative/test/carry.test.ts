// Take a session to another project (Labs): what goes, what never does, and how strictly what comes is read.
import { describe, expect, it, vi } from "vitest";
import { CARRY_LIMITS, CARRY_SETTING, carriedCards, carryLab, carrySeen, carryShape, carryTooMuch, carryWords, hasCarry, hasPictures, laneIn, placeName, readCarry, shapeWords, takeCarry, TAKE_REFUSED, type Carry } from "../src/carry";
import { HANDOFF_MAX_AGE_MS } from "../src/handoff";
import { boardOf, defaultTitle, itemProblem, reactId, voteId, type Card, type Entry, type Item } from "../src/model";
import manifest from "../manifest.json";

const fx = vi.hoisted(() => ({ places: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { get places() { return fx.places; } } }));

const NOW = 1_800_000_000_000, ID = "abcdefgh12345678", AMY = { id: "u_amy", name: "Amy Lee" }, BEN = { id: "u_ben", name: "Ben" };
const FROM = { title: "Names for the launch", kind: "brainstorm" as const, place: "Launch plan" };
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: AMY, at: NOW + id.charCodeAt(0), ...o } });
const views = (entries: Entry<Item>[], byVotes = false) => boardOf(entries, "brainstorm", "u_ben", byVotes).lanes.flatMap((l) => l.cards);
const words = (o: Partial<Carry> = {}): Carry => ({ v: 1, id: ID, at: NOW, carries: "words", title: "Names", kind: "brainstorm", cards: [{ text: "One", lane: "ideas" }], from: { place: "Launch plan" }, ...o });
const read = (c: unknown, now = NOW) => readCarry({ carry: c }, now);

it("is a Labs switch that is off by default, and on only when it is exactly true", () => {
  expect(manifest.settings.find((s) => s.key === CARRY_SETTING)).toMatchObject({ type: "boolean", default: false, title: "Labs: Take a session to another project" });
  expect([carryLab({ labsCarry: true }), carryLab({ labsCarry: "true" }), carryLab({}), carryLab(null)]).toEqual([true, false, false, false]);
});

/** A shape says nothing anybody wrote: no card, no name, and not the project it came from. */
const shape = words({ carries: "shape", title: defaultTitle("brainstorm", NOW), from: { place: "" }, cards: [] });

describe("what goes", () => {
  it("is the words, lane and label of each card, and nothing about anybody", () => {
    const picked = views([
      card("a", { label: "risk", last: { at: 5 }, about: { k: "button", t: "Save" }, taken: { session: "s-secret" }, changed: { at: 7, app: "Shop" } }), card("b", { lane: "decided", by: BEN, label: null }),
      { id: voteId("a", "u_ben"), value: { t: "vote", card: "a", by: BEN, at: NOW } }, { id: reactId("a", "u_ben", "love"), value: { t: "react", card: "a", kind: "love", by: BEN, at: NOW } },
    ]);
    const c = carryWords(FROM, picked, false, ID, NOW);
    expect(c).toEqual({ v: 1, id: ID, at: NOW, carries: "words", title: "Names for the launch", kind: "brainstorm", from: { place: "Launch plan" },
      cards: [{ text: "Card a", lane: "ideas", label: "risk" }, { text: "Card b", lane: "decided" }] });
    expect(JSON.stringify(c)).not.toMatch(/Amy|Ben|u_|vote|love|Save|secret|Shop/);
  });

  it("goes in the order it was written where the board shows an order made from votes", () => {
    const picked = views([card("a"), card("b"), { id: voteId("b", "u_ben"), value: { t: "vote", card: "b", by: BEN, at: NOW } }], true);
    expect(picked.map((c) => c.id)).toEqual(["b", "a"]);
    expect(carryWords(FROM, picked, true, ID, NOW).cards.map((c) => c.text)).toEqual(["Card a", "Card b"]);
  });

  it("takes a link with its address, and knows a picture or a file cannot go", () => {
    const link = views([card("a", { media: { k: "link", url: "https://example.com/a", host: "example.com" } })]), file = views([card("b", { media: { k: "file", name: "b.txt", type: "", size: 1 } })]);
    expect(carryWords(FROM, link, false, ID, NOW).cards[0]?.text).toBe("Card a\nhttps://example.com/a");
    expect([hasPictures(link), hasPictures(file)]).toEqual([false, true]);
  });

  it("is only the kind and the voting rules for a shape", () => {
    expect(carryShape("brainstorm", { votes: 3, hidden: true, t: "rules", by: AMY } as never, ID, NOW)).toEqual({ ...shape, rules: { votes: 3, hidden: true } });
    expect(carryShape("brainstorm", null, ID, NOW)).toEqual(shape);
  });

  it("never cuts an emoji in half", () => {
    const c = carryWords({ ...FROM, title: `${"x".repeat(118)}😀😀` }, views([card("a")]).map((v) => ({ ...v, card: { ...v.card, text: `${"y".repeat(498)}😀😀` } })), false, ID, NOW);
    for (const s of [c.title, c.cards[0]?.text ?? ""]) expect(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(s)).toBe(true);
    expect(c.title.length).toBeLessThanOrEqual(CARRY_LIMITS.title);
    expect(c.cards[0]?.text.length).toBeLessThanOrEqual(CARRY_LIMITS.text);
  });

  it("says so rather than leave cards behind when there are too many or they are too long", () => {
    const many = (n: number, text = "One") => words({ cards: Array.from({ length: n }, () => ({ text, lane: "ideas" })) });
    expect(carryTooMuch(many(60))).toBeNull();
    expect(carryTooMuch(many(61))).toContain("at most 60 cards");
    expect(carryTooMuch(many(60, "字".repeat(500)))).toContain("too many words");
  });

  it("names a place on this device by nothing, as its name may only be an id", () => {
    expect(placeName({ kind: "personal", label: { workspace: "local:x1" } })).toBe("");
    expect(placeName({ kind: "workspace", label: { workspace: "Design" } })).toBe("Design");
    expect(placeName({ kind: "project", label: { workspace: "Design", project: "Launch plan" } })).toBe("Launch plan");
  });
});

describe("asking where", () => {
  it("shows the first words of three cards and how many there are, and says nothing when it went or was put away", async () => {
    const take = vi.fn(async (_ask: unknown): Promise<unknown> => ({ ok: true }));
    fx.places = { take };
    const c = words({ cards: ["One\nmore", "Two", "Three", "Four"].map((text) => ({ text, lane: "ideas" })) });
    expect(await takeCarry(c)).toBeNull();
    expect(take.mock.calls).toEqual([[{ view: "main", params: { carry: c }, carries: "words", what: { title: "Names", lines: ["One more", "Two", "Three"], count: 4 } }]]);
    take.mockResolvedValue({ ok: false, reason: "cancelled" });
    expect(await takeCarry(c)).toBeNull();
  });

  it("says why when it did not go, also with an older Mini, and sends nothing that is too much", async () => {
    for (const reason of ["hidden", "nowhere", "refused", "failed"] as const) {
      fx.places = { take: async () => ({ ok: false, reason }) };
      expect((await takeCarry(words()))?.text).toBe(TAKE_REFUSED[reason]);
    }
    fx.places = {};
    expect((await takeCarry(words()))?.text).toBe(TAKE_REFUSED.refused);
    fx.places = undefined;
    expect((await takeCarry(words()))?.text).toBe(TAKE_REFUSED.refused);
    const take = vi.fn();
    fx.places = { take };
    expect((await takeCarry(words({ cards: Array.from({ length: 61 }, () => ({ text: "x", lane: "ideas" })) })))?.problem).toBe(false);
    expect(take).not.toHaveBeenCalled();
  });
});

describe("what comes", () => {
  it("is what was sent", () => {
    const c = carryWords(FROM, views([card("a", { label: "idea" }), card("b", { lane: "decided" })]), false, ID, NOW), s = carryShape("brainstorm", { votes: 5, hidden: false }, ID, NOW);
    expect(read(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(read(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it("drops what it does not know", () => {
    const got = read({ ...words(), by: AMY, from: { place: "Launch\nplan", workspace: "w1" }, cards: [{ text: "One", lane: "ideas", label: "shiny", by: AMY, votes: 4 }] });
    expect(got).toEqual(words());
    expect(read({ ...words({ carries: "shape" }), rules: { votes: 99, hidden: true } })).toEqual(shape);
  });

  it("falls back to a brainstorm, and to the first lane of the kind", () => {
    expect(read(words({ kind: "party" as never, cards: [{ text: "One", lane: "agenda" }] }))).toMatchObject({ kind: "brainstorm", cards: [{ lane: "ideas" }] });
    expect([laneIn("review", "change"), laneIn("review", "ideas"), laneIn("meeting", 4)]).toEqual(["change", "good", "agenda"]);
  });

  it("is nothing when it is stale, malformed or empty", () => {
    expect(read(words(), NOW + HANDOFF_MAX_AGE_MS)).not.toBeNull();
    expect(read(words(), NOW + HANDOFF_MAX_AGE_MS + 1)).toBeNull();
    for (const bad of [null, "x", [], words({ v: 2 as never }), words({ id: "no way" }), words({ at: "now" as never }), words({ carries: "all" as never }), words({ title: 4 as never }), words({ cards: [] }), words({ cards: [{ text: "  ", lane: "ideas" }] }),
      words({ cards: [{ text: 4 as never, lane: "ideas" }] }), words({ cards: "x" as never }), words({ cards: Array.from({ length: 61 }, () => ({ text: "x", lane: "ideas" })) })]) expect(read(bad)).toBeNull();
    expect([hasCarry({ carry: 1 }), hasCarry({ session: "s" }), hasCarry(null), hasCarry([])]).toEqual([true, false, false, false]);
  });

  it("is written by the person who adds it, as cards the session takes", () => {
    const made = carriedCards([{ text: "One", lane: "decided", label: "risk" }, { text: "Two", lane: "ideas" }], "meeting", BEN, 5, (c) => `i-${c.text}`);
    expect(made).toEqual([{ id: "i-One", card: { t: "card", text: "One", lane: "agenda", by: BEN, at: 5, label: "risk" } }, { id: "i-Two", card: { t: "card", text: "Two", lane: "agenda", by: BEN, at: 6 } }]);
    expect(made.map((m) => itemProblem(m.card))).toEqual([null, null]);
  });
});

it("says which lanes and rules come, and who will see it", () => {
  const lanes = "Comes with the lanes Ideas, Shortlist and Decided, and no cards.";
  expect(shapeWords({ kind: "brainstorm", rules: { votes: 0, hidden: false } })).toBe(lanes);
  expect(shapeWords({ kind: "brainstorm", rules: { votes: 3, hidden: true } })).toBe(`${lanes} 3 votes each, hidden until shown.`);
  expect(shapeWords({ kind: "brainstorm" })).toBe(`${lanes} The voting rules could not be read, so people vote freely.`);
  expect(carrySeen(words(), { kind: "project", label: { workspace: "Design", project: "Website refresh" } })).toBe("From Launch plan. Everyone in Website refresh will see what you add.");
  expect(carrySeen(shape, { kind: "workspace", label: { workspace: "Design" } })).toBe("Everyone in Design will see what you add.");
  expect(carrySeen(words({ from: { place: "" } }), { kind: "personal", label: { workspace: "local:x" } })).toBe("From a workspace on this device. What you add stays on this device.");
});
