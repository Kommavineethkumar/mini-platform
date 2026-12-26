import { describe, expect, it } from "vitest";
import { COUNT_MAX, PASSAGES_PER_TAB, TABS_MAX, TAB_TEXT_MAX, cleanQuery, countWords, findInName, findInText, maySearch, pageText, planSearch, resultLine, skippedLines, worthSearching, type PageAt, type PageText } from "./findInTabs";
import type { Tab } from "./types";

const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 1, ...extra });
const text = (s: string): PageText => { const t = pageText(s); if (!t) throw new Error("no text"); return t; };
const marked = (s: string, q: string) => findInText(text(s), q).passages.map((p) => p.marks.map(([a, b]) => p.text.slice(a, b)));

describe("which tabs are searched", () => {
  it("reads loaded web pages in tab order, and never a private tab or an agent's", () => {
    const list = [tab("a"), tab("secret", { private: true }), tab("bot", { agent: true }), tab("taken", { agent: true, control: "person" }), tab("b", { pinned: true })];
    const plan = planSearch(list, () => "here");
    expect(plan.read.map((t) => t.id)).toEqual(["a", "b"]);
    expect(plan).toMatchObject({ asleep: [], snoozed: 0, elsewhere: 0, mute: 0, over: 0, hasPrivate: true, hasAgent: true });
    for (const t of list.slice(1, 4)) expect(maySearch(t)).toBe(false);
    expect(maySearch(undefined)).toBe(false);
  });
  it("counts sleeping, snoozed and unloaded tabs instead of waking them, even when a page is still there", () => {
    const at: Record<string, PageAt> = { here: "here", asleep: "here", later: "here", cold: "none", other: "elsewhere", dumb: "mute" };
    const plan = planSearch([tab("here"), tab("asleep", { sleeping: true }), tab("later", { snoozedUntil: 9 }), tab("cold"), tab("other"), tab("dumb")], (id) => at[id] ?? "none");
    expect(plan.read.map((t) => t.id)).toEqual(["here"]);
    expect(plan.asleep.map((t) => t.id)).toEqual(["asleep", "cold"]);
    expect(plan).toMatchObject({ snoozed: 1, elsewhere: 1, mute: 1 });
  });
  it("leaves out start pages and the Browser's own pages without counting them", () => {
    const plan = planSearch([tab("n", { url: "mini://newtab" }), tab("h", { url: "mini://history" }), tab("e", { url: "" }), tab("bl", { url: "about:blank" })], () => "none");
    expect(plan).toMatchObject({ read: [], asleep: [] });
  });
  it("reads at most so many tabs, the ones used last, still in tab order", () => {
    const list = Array.from({ length: TABS_MAX + 5 }, (_, i) => tab(`t${i}`, { lastActive: i }));
    const plan = planSearch(list, () => "here");
    expect(plan.over).toBe(5);
    expect(plan.read).toHaveLength(TABS_MAX);
    expect(plan.read[0]?.id).toBe("t5");
  });
});

describe("a page's text", () => {
  it("takes only text, cut to size, and treats an empty page as nothing", () => {
    for (const bad of [null, undefined, 5, {}, ["x"], "", " \n\u200b "]) expect(pageText(bad)).toBeNull();
    expect(pageText("a".repeat(TAB_TEXT_MAX + 50))?.text).toHaveLength(TAB_TEXT_MAX);
  });
  it("drops characters nobody sees, so they neither hide a match nor turn a passage around", () => {
    expect(text("infor\u00admation\u202e and\u00a0more").text).toBe("information and more");
    expect(marked("a pro\u200bgram here", "program")).toEqual([["program"]]);
  });
  it("does not search the line Mini adds over a frame's text", () => {
    expect(findInText(text("Main words\n\nFrame: help.example\nInside the box"), "frame").count).toBe(0);
    expect(findInText(text("Main words\n\nFrame: help.example\nInside the box"), "inside").count).toBe(1);
  });
  it("keeps every letter in its place whatever its small form is", () => {
    const t = text("İstanbul and ISTANBUL, ΟΔΟΣ");
    expect(t.low).toHaveLength(t.text.length);
    expect(marked("İstanbul and ISTANBUL", "istanbul")).toEqual([["ISTANBUL"]]);
    expect(marked("ΟΔΟΣ", "οδος")).toEqual([["ΟΔΟΣ"]]);
  });
});

describe("the words", () => {
  it("are one tidy line, long enough to mean something", () => {
    expect(cleanQuery("  refund \n policy ")).toBe("refund policy");
    expect(cleanQuery("x".repeat(900))).toHaveLength(200);
    expect(worthSearching("a")).toBe(false);
    expect(worthSearching("")).toBe(false);
    expect(worthSearching("水")).toBe(true);
    expect(worthSearching("ab")).toBe(true);
  });
});

describe("passages", () => {
  it("counts every match, in any case, and marks the words as the page wrote them", () => {
    const f = findInText(text("Refund rules. A refund takes 5 days. No REFUNDS on sale items."), "refund");
    expect(f.count).toBe(3);
    expect(f.passages).toHaveLength(1);
    expect(marked("Refund rules. A refund takes 5 days. No REFUNDS on sale items.", "refund")).toEqual([["Refund", "refund", "REFUND"]]);
  });
  it("is a short piece cut between words, with what was cut said on both sides", () => {
    const long = `${"before ".repeat(40)}the deposit is returned ${"after ".repeat(60)}`;
    const [p] = findInText(text(long), "deposit").passages;
    expect(p?.text.length).toBeLessThan(190);
    expect(p).toMatchObject({ cutStart: true, cutEnd: true, nth: 1 });
    expect(p?.text.startsWith("before")).toBe(true);
    expect(p?.text.endsWith("after")).toBe(true);
    // A whole line needs no sign that something was cut.
    expect(findInText(text("One\nThe deposit is small\nThree"), "deposit").passages[0]).toMatchObject({ text: "The deposit is small", cutStart: false, cutEnd: false });
  });
  it("prefers sentences to menu labels, shows each line once, and says which match each one is", () => {
    const page = "Pricing\nPricing\nHome\nOur pricing changed in March for every plan.\nFooter\nPricing\nThe old pricing stays until June for yearly plans.\nSee pricing for schools, which is a separate page.";
    const f = findInText(text(page), "pricing");
    expect(f.count).toBe(6);
    expect(f.passages.map((p) => p.nth)).toEqual([3, 5, 6]);
    expect(f.passages.length).toBeLessThanOrEqual(PASSAGES_PER_TAB);
  });
  it("stops counting at a limit and never splits a pair of code units", () => {
    const f = findInText(text("ab ".repeat(COUNT_MAX + 40)), "ab");
    expect(f).toMatchObject({ count: COUNT_MAX, capped: true });
    expect(countWords(f)).toBe("More than 999 matches");
    const faces = "😀".repeat(200);
    const p = findInText(text(`${faces}word${faces}`), "word").passages[0];
    expect(p?.text).not.toMatch(/^[\udc00-\udfff]|[\ud800-\udbff]$/);
  });
  it("treats what was typed as words, not a pattern, and finds nothing in nothing", () => {
    expect(marked("costs $5 (net) .*", ".*")).toEqual([[".*"]]);
    expect(findInText(text("abc"), "x")).toEqual({ count: 0, capped: false, passages: [] });
    expect(findInText(text("abc"), "").count).toBe(0);
  });
});

describe("a tab that was not read", () => {
  it("is found by the title or address the tab list already shows", () => {
    expect(findInName("Deposit rules", "law.example/deposit", "DEPOSIT")).toEqual({ title: "Deposit rules", titleMarks: [[0, 7]], address: "law.example/deposit", addressMarks: [[12, 19]] });
    expect(findInName("Rates", "bank.example", "deposit")).toBeNull();
    expect(findInName("Rates", "bank.example", "")).toBeNull();
  });
});

describe("what it says", () => {
  const none = { asleep: [] as Tab[], snoozed: 0, elsewhere: 0, mute: 0, over: 0, hasPrivate: false, hasAgent: false };
  it("the result line follows the search", () => {
    expect(resultLine({ query: "", asked: 3, answered: 0, hits: 0, names: 0 })).toBe("");
    expect(resultLine({ query: "a", asked: 3, answered: 0, hits: 0, names: 0 })).toBe("Type at least 2 letters.");
    expect(resultLine({ query: "ab", asked: 3, answered: 1, hits: 0, names: 0 })).toBe("Searching 3 tabs…");
    expect(resultLine({ query: "ab", asked: 3, answered: 1, hits: 1, names: 0 })).toBe("Found in 1 tab so far. Still searching…");
    expect(resultLine({ query: "ab", asked: 3, answered: 3, hits: 2, names: 0 })).toBe("Found in 2 of 3 tabs.");
    expect(resultLine({ query: "ab", asked: 3, answered: 3, hits: 0, names: 0 })).toBe("Not found in the 3 tabs searched.");
    expect(resultLine({ query: "ab", asked: 0, answered: 0, hits: 0, names: 0 })).toBe("No loaded tabs to search.");
    expect(resultLine({ query: "ab", asked: 3, answered: 3, hits: 0, names: 1 })).toBe("Not found in the 3 tabs searched. 1 tab not loaded now has it in the title or address.");
    expect(resultLine({ query: "ab", asked: 0, answered: 0, hits: 0, names: 2 })).toBe("No loaded tabs to search. 2 tabs not loaded now have it in the title or address.");
  });
  it("says how many tabs were not searched and why, and nothing when all were", () => {
    expect(skippedLines(none, 0, 0)).toEqual([]);
    expect(skippedLines({ ...none, asleep: [tab("a")] }, 0, 0)).toEqual(["1 tab was not searched, only its title, because it is asleep or not loaded yet. Open a tab to search its page."]);
    expect(skippedLines({ ...none, asleep: [tab("a"), tab("b")], snoozed: 1, elsewhere: 2, mute: 1, hasPrivate: true, hasAgent: true }, 1, 0)).toEqual([
      "2 tabs were not searched, only their titles, because they are asleep or not loaded yet. Open a tab to search its page.",
      "1 snoozed tab was not searched.",
      "2 tabs open in another Browser view were not searched.",
      "2 tabs did not give any text to search.",
      "Private tabs and the agent's tabs are never searched.",
    ]);
    expect(skippedLines(none, 0, 3)[0]).toBe("This web preview can't read other sites' pages, so 3 tabs were not searched. Use the Mini desktop app to search them.");
  });
});
