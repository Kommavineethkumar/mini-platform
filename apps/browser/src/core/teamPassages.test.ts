import { describe, expect, it } from "vitest";
import type { CollabEntry } from "@mini/types";
import { teamRows, type TeamEntry, type TeamPage } from "./teamPages";
import { PAGE_PASSAGES_MAX, QUOTE_MAX, SAY_MAX, cleanQuote, cleanSay, orphans, pageOfPassage, passageEntryId, shortQuote, teamPassageProblem, teamPassageRows, type TeamPassage } from "./teamPassages";

const asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" };
const page = (over: Partial<TeamPage> = {}): TeamPage => ({ v: 1, url: "https://tides.example/tables", title: "Tide tables", at: 1_000, by: asha, ...over });
const passage = (over: Partial<TeamPassage> = {}): TeamPassage => ({ v: 1, quote: "High water at noon", at: 2_000, by: ben, ...over });
const entry = <T extends { by: { id: string } }>(id: string, value: T, by = value.by.id): CollabEntry<T> => ({ id, value, by, seq: 1, at: 1 });
const rowsOf = (all: CollabEntry<unknown>[], me = asha.id) => teamPassageRows(all, teamRows(all as CollabEntry<TeamEntry>[], me), me);

describe("the words that go", () => {
  it("are one plain line", () => {
    expect(cleanQuote("  High\n water\u202e  at noon ")).toEqual({ quote: "High water at noon", cut: false });
    expect(cleanQuote(" \n ").quote).toBe("");
    expect(cleanSay(` Leave\nby ten ${"x".repeat(SAY_MAX)}`)).toHaveLength(SAY_MAX);
  });
  it("are cut at a word when they are long, and never inside a character", () => {
    const { quote, cut } = cleanQuote("harbour ".repeat(200));
    expect(cut).toBe(true);
    expect(quote.length).toBeLessThanOrEqual(QUOTE_MAX);
    expect(quote.endsWith("harbour")).toBe(true);
    const wave = cleanQuote(`x${"🌊".repeat(QUOTE_MAX)}`).quote;
    expect(wave).toBe(`x${"🌊".repeat(Math.floor((QUOTE_MAX - 1) / 2))}`);
    expect(teamPassageProblem("q:tide:one1", passage({ quote: wave }))).toBeNull();
    expect(shortQuote("High water at noon, and again at midnight", 22)).toBe("High water at noon…");
    expect(shortQuote("Short", 22)).toBe("Short");
  });
});

it("believes a passage only in the form it is sent in", () => {
  const id = passageEntryId("p:tide", "one1");
  expect(id).toBe("q:tide:one1");
  expect(pageOfPassage(id)).toBe("p:tide");
  expect(teamPassageProblem(id, passage({ say: "Leave by ten" }))).toBeNull();
  expect(teamPassageProblem("p:tide", passage())).toBeUndefined();
  for (const [at, bad] of [["q:tide", passage()], [id, passage({ quote: "" })], [id, passage({ quote: "two\nlines" })], [id, passage({ quote: "x".repeat(QUOTE_MAX + 1) })], [id, passage({ say: "" })], [id, passage({ at: 0 })], [id, null]] as const)
    expect(teamPassageProblem(at, bad), JSON.stringify(bad)?.slice(0, 60)).toEqual(expect.any(String));
});

describe("the passages of each page", () => {
  it("come in the order they were marked, and only from who wrote them", () => {
    const all = [entry("p:tide", page()), entry("q:tide:late", passage({ at: 9_000, by: asha })), entry("q:tide:early", passage()), entry("q:tide:forged", passage(), "u_eve"), entry("q:gone:one1", passage())];
    expect(Object.keys(rowsOf(all))).toEqual(["p:tide"]);
    expect(rowsOf(all)["p:tide"]?.map((p) => [p.id, p.mine])).toEqual([["q:tide:early", false], ["q:tide:late", true]]);
  });
  it("are together when two people added the page at once", () => {
    const all = [entry("p:tide", page()), entry("p:tide2", page({ at: 1_001, by: ben, url: "https://www.tides.example/tables/" })), entry("q:tide:one1", passage()), entry("q:tide2:two2", passage({ at: 3_000 }))];
    expect(rowsOf(all)).toEqual({ "p:tide": [expect.objectContaining({ id: "q:tide:one1" }), expect.objectContaining({ id: "q:tide2:two2" })] });
  });
  it("stop at the most a page can have", () => {
    const all = [entry("p:tide", page()), ...Array.from({ length: PAGE_PASSAGES_MAX + 3 }, (_, i) => entry(`q:tide:many${i}`, passage({ at: 2_000 + i })))];
    expect(rowsOf(all)["p:tide"]).toHaveLength(PAGE_PASSAGES_MAX);
  });
});

it("lets go of my own passages once their page has been gone a while", () => {
  const all = [entry("p:tide", page()), entry("q:tide:one1", passage()), entry("q:gone:mine", passage()), entry("q:gone:hers", passage({ by: asha })), entry("q:gone:just", passage({ at: 5_000_000 }))];
  expect(orphans(all, ben.id, 5_000_100)).toEqual(["q:gone:mine"]);
});
