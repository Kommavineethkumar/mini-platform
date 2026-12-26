import { describe, expect, it } from "vitest";
import { MAX_QUOTE, capture, locate, onPage, plain, type Anchor } from "../src/comments/anchor";

const PLAN = "# Trip plan\n\nWe leave on Friday at nine from the north gate.\n\n- bread and cheese\n- the red balloon\n\nBack on Sunday evening, before it gets dark.";
const on = (text: string, words: string, nth = 0): Anchor => {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = text.indexOf(words, at + 1);
  const a = capture(text, at, at + words.length);
  if (!a) throw new Error("no words");
  return a;
};
/** The words a comment is on in `text`, or null. */
const said = (text: string, a: Anchor) => { const p = locate(text, a); return p && text.slice(p.from, p.to); };

describe("the words a comment is about", () => {
  it("keeps the words, what stood around them and where, without spaces at the ends", () => {
    const from = PLAN.indexOf(" the red");
    expect(capture(PLAN, from, from + 17)).toMatchObject({ quote: "the red balloon", at: from + 1, alone: true });
    expect(capture(PLAN, from + 17, from)?.quote).toBe("the red balloon");
    expect(capture("bread", 0, 5)).toEqual({ quote: "bread", before: "", after: "", at: 0, alone: true });
  });
  it("is nothing without words, or with too many", () => {
    expect(capture(PLAN, 3, 3)).toBeNull();
    expect(capture("a \n b", 1, 4)).toBeNull();
    expect(capture("x".repeat(MAX_QUOTE + 1), 0, MAX_QUOTE + 1)).toBeNull();
  });
  it("never keeps half of a letter that takes two", () => {
    const text = `${"🙂".repeat(40)}x park ${"🙂".repeat(40)}`, a = on(text, "park");
    expect([...a.before, ...a.after].every((c) => c.length === 2 || !/[\ud800-\udfff]/.test(c))).toBe(true);
    expect(said(text, a)).toBe("park");
  });
});

describe("where they are now", () => {
  it("stay found when text is added or taken out above and below", () => {
    const a = on(PLAN, "bread and cheese");
    expect(said(`A new first line\n\n${PLAN}\n\nAnd a last one`, a)).toBe("bread and cheese");
    expect(said(PLAN.replace("We leave on Friday at nine from the north gate.\n\n", ""), a)).toBe("bread and cheese");
    expect(locate(PLAN, a)?.changed).toBe(false);
  });
  it("stay found when everything around them was written again", () => {
    expect(said("Shopping: bread and cheese, then home", on(PLAN, "bread and cheese"))).toBe("bread and cheese");
  });
  it("stay found where they are moved to", () => {
    const a = on(PLAN, "the red balloon");
    expect(said(`- the red balloon\n${PLAN.replace("- the red balloon\n", "")}`, a)).toBe("the red balloon");
  });
  it("are still the passage when words inside it change", () => {
    const a = on(PLAN, "the red balloon"), now = PLAN.replace("the red balloon", "the big blue balloon");
    expect(locate(now, a)?.changed).toBe(true);
    expect(said(now, a)).toBe("the big blue balloon");
    expect(said(PLAN.replace("cheese", "cheeses"), on(PLAN, "bread and cheese"))).toBe("bread and cheese");
    expect(said(PLAN.replace("leave on Friday at nine", "leave at nine"), on(PLAN, "We leave on Friday at nine"))).toBe("We leave at nine");
  });
  it("are found when the inside and one side both changed", () => {
    const a = on(PLAN, "We leave on Friday at nine from the north gate.");
    const now = PLAN.replace("# Trip plan", "# The big trip").replace("on Friday at nine", "on Saturday at ten").replace("Back on", "We are back on");
    expect(said(now, a)).toBe("We leave on Saturday at ten from the north gate.");
  });
  it("are gone when they were deleted, or other words stand there", () => {
    expect(locate(PLAN.replace("- the red balloon\n", ""), on(PLAN, "the red balloon"))).toBeNull();
    expect(locate(PLAN.replace("Friday", "Monday"), on(PLAN, "Friday"))).toBeNull();
    expect(locate("", on(PLAN, "Friday"))).toBeNull();
  });
  it("come back when a deletion is undone", () => {
    const a = on(PLAN, "the red balloon");
    expect(locate(PLAN.replace("the red balloon", ""), a)).toBeNull();
    expect(said(PLAN, a)).toBe("the red balloon");
  });
  it("tell the same words in two places apart by what is around them", () => {
    const text = "Asha brings plates.\nPriya brings plates.\nWe all bring plates.", a = on(text, "brings plates", 1), now = `First line\n${text}`;
    expect(locate(now, a)?.from).toBe(now.indexOf("brings plates", now.indexOf("Priya")));
    // Only the other one is left: the comment was not about that.
    expect(locate("Asha brings plates.\nWe all bring plates.", a)).toBeNull();
  });
  it("the same line twice: the nearer one", () => {
    const text = `${"- buy milk\n".repeat(30)}`, a = on(text, "buy milk", 12);
    expect(locate(text, a)?.from).toBe(a.at);
  });
  it("a short word does not land on another word that holds it, or on a chance one", () => {
    const a = on("We need art for the wall.", "art");
    expect(locate("The party starts at ten.", a)).toBeNull();
    expect(locate("Nobody knows much about art, sadly", a)).toBeNull();
    expect(said("Today: We need art for the walls.", a)).toBe("art");
  });
  it("stays quick in a long note full of the same word", () => {
    const text = "the cat and the dog ".repeat(20_000), a = on(text, "the", 9_000), t = performance.now();
    locate(text, a);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("the passage in Preview", () => {
  it("reads a line as Preview shows it", () => {
    expect(plain("- [ ] **Call** [the hall](https://example.com) about `keys`")).toBe("Call the hall about keys");
    expect(plain("## The *big* day")).toBe("The big day");
    expect(plain("snake_case_name stays")).toBe("snake_case_name stays");
    expect(plain("see [[n_1|Packing list]]")).toBe("see Packing list");
  });
  it("marks each line of it, and none it cannot tell apart", () => {
    const text = "Plan\n\n- **bread** and cheese\n- plums\n\nplums again", page = "Plan\nbread and cheese\nplums\nplums again";
    const cut = (from: number, to: number) => onPage(page, text, { from, to }).map((m) => page.slice(m.from, m.to));
    expect(cut(text.indexOf("- **"), text.indexOf("\n\nplums"))).toEqual(["bread and cheese", "plums"]);
    expect(onPage(page, text, { from: text.lastIndexOf("plums"), to: text.lastIndexOf("plums") + 5 })[0]?.from).toBe(page.lastIndexOf("plums"));
    expect(onPage("plums only once here, not plums twice", text, { from: text.indexOf("- plums"), to: text.indexOf("- plums") + 7 })).toHaveLength(1);
    expect(onPage("plums", "plums and plums and plums", { from: 10, to: 15 })).toHaveLength(1);
    expect(onPage("plums plums", "plums and plums and plums", { from: 10, to: 15 })).toEqual([]);
  });
});
