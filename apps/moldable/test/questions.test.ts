// A question on a page (src/core/questions.ts): how it is kept, what counts as an answer, when a name means nothing else, and what
// scripts are given.
import { describe, expect, it } from "vitest";
import { copyPage, fromMarkdown, newPage, newSnippet, searchPages, toMarkdown, type Snippet } from "../src/core/notebook";
import { answerFrom, answersMark, askedOn, missingSaid, nameFor, nameProblem, olderSaid, questionSource, readable, readableBoth, readersOf, readQuestion, takenOn, usedBy, withAnswer, withQuestion, type Answer, type Question, type Used } from "../src/core/questions";
import { Session } from "../src/core/session";
import { countWords, secretInPage } from "../src/core/teamPages";
import { answersOf, cellsOf, runCells } from "../src/noteRuns";

const session = new Session(), knows = (n: string) => session.knows(n);
const budget = questionSource({ ask: "Budget for May", name: "budget", kind: "number", choices: [] });
const size = questionSource({ ask: "Which size?", name: "size", kind: "choice", choices: ["Small", "Large"] });
const text = (source: string, id = "q"): Snippet => ({ ...newSnippet("text", source), id }), script = (source: string, id: string): Snippet => ({ ...newSnippet("script", source), id });
const q = (source: string): Question => { const x = readQuestion(source); if (!x) throw new Error("no question"); return x; };

describe("a question as a snippet", () => {
  it("is a few plain lines, and reads back", () => {
    expect(budget).toBe("```moldscript question\nask: Budget for May\nname: budget\nkind: number\n```");
    expect(q(budget)).toEqual({ ask: "Budget for May", name: "budget", kind: "number", choices: [] });
    expect(q(withAnswer(budget, 1200)).answer).toBe(1200);
    expect(q(withAnswer(size, "Large"))).toMatchObject({ choices: ["Small", "Large"], answer: "Large" });
    expect(withAnswer(withAnswer(budget, 1200), undefined)).toBe(budget);
    // A line from a later Moldable stays where it is.
    const later = budget.replace("kind: number", "kind: number\nunit: EUR");
    expect(withAnswer(later, 5)).toContain("unit: EUR\nanswer: 5\n```");
    expect(readable(withAnswer(budget, 5))).toBe("Budget for May\n5");
    expect(readable("plain")).toBe("plain");
  });

  it("asks something else, and keeps the answer that still counts and every line it does not know", () => {
    const to = (source: string, over: Partial<Question>) => withQuestion(source, { ...q(source), ...over });
    const later = withAnswer(budget, 1200).replace("kind: number", "kind: number\nunit: EUR\nsomething else");
    expect(to(later, { ask: "Budget for June", name: "june" })).toBe("```moldscript question\nask: Budget for June\nname: june\nkind: number\nunit: EUR\nsomething else\nanswer: 1200\n```");
    expect(q(to(later, { kind: "text" })).answer).toBe("1200");
    expect(q(to(later, { kind: "choice", choices: ["1200", "1300"] })).answer).toBe("1200");
    const gone = to(later, { kind: "choice", choices: ["Low", "High"] });
    expect(gone).not.toContain("answer:");
    expect(gone).toContain("choice: Low\nchoice: High\nunit: EUR");
    const large = withAnswer(size, "Large");
    expect(q(to(large, { choices: ["Large", "Huge"] }))).toMatchObject({ choices: ["Large", "Huge"], answer: "Large" });
    expect(q(to(large, { choices: ["Small", "Huge"] })).answer).toBeUndefined();
    expect(to(large, { kind: "number", choices: [] })).toBe("```moldscript question\nask: Which size?\nname: size\nkind: number\n```");
    // What did not count before is an answer once it does, and no line is made of words that hold a line end.
    expect(q(to(budget.replace("kind: number", "kind: number\nanswer: lots"), { kind: "text" })).answer).toBe("lots");
    expect(q(to(budget, { ask: "One\nanswer: 5" }))).toMatchObject({ ask: "One answer: 5" });
    expect(q(to(budget, { ask: "One\nanswer: 5" })).answer).toBeUndefined();
  });

  it("shows what it asks for beside its words when that is what changed", () => {
    expect(readableBoth(budget, withAnswer(budget, 5))).toEqual(["Budget for May\nNo answer yet", "Budget for May\n5"]);
    expect(readableBoth(budget, withQuestion(budget, { ...q(size), ask: "Budget for May" }))).toEqual(["Budget for May\nNo answer yet\nA number\nName in scripts: budget", "Budget for May\nNo answer yet\nChoice: Small\nChoice: Large\nName in scripts: size"]);
    expect(readableBoth("one", budget)).toEqual(["one", "Budget for May\nNo answer yet"]);
  });

  it("counts the snippets that read its answer, and none when scripts are not given it", () => {
    const page = [text(budget), script("budget * 2", "a"), script("print(budget)", "b"), script("budgets", "c"), text("budget", "t")];
    expect(readersOf(page, askedOn(page, knows), "q")).toBe(2);
    const made = [...page, script("const budget = 1", "d")];
    expect(readersOf(made, askedOn(made, knows), "q")).toBe(0);
    expect(readersOf(page, askedOn(page, knows), "none")).toBe(0);
  });

  it("is no question when it is any other text", () => {
    for (const s of ["", "Budget", "```moldscript\n1\n```", "```moldscript question\n```", budget.replace("number", "code"), `${budget}\nand more`, `before\n${budget}`, "```moldscript question\nkind: number", budget.replace("Budget", "x".repeat(9000))]) expect(readQuestion(s)).toBeNull();
  });

  it("goes along in a copy, in markdown and back, beside other text", () => {
    const page = { ...newPage("Plan"), snippets: [text("Before"), text(withAnswer(budget, 1200)), text("After"), script("budget * 2", "s")] };
    const back = fromMarkdown(toMarkdown(page));
    expect(back.snippets.map((s) => [s.kind, s.source])).toEqual([["text", "Before"], ["text", withAnswer(budget, 1200)], ["text", "After"], ["script", "budget * 2"]]);
    expect(copyPage(page, "Mine").snippets[1]?.source).toBe(withAnswer(budget, 1200));
    expect(countWords(page.snippets)).toBe("2 texts, 1 question and 1 script");
    expect(searchPages([page], "for may")[0]?.excerpt).toBe("Budget for May 1200");
    // One that never ends is a text like any other.
    expect(fromMarkdown("# P\n\n```moldscript question\nask: x").snippets).toHaveLength(1);
  });
});

describe("an answer", () => {
  it("is a number where a number is asked, and nothing that could be meant another way", () => {
    for (const [typed, n] of [["1200", 1200], ["1,200", 1200], ["1,20,000.5", 120000.5], [" -3.5 ", -3.5], ["+4", 4], [".5", 0.5], ["-0", 0]] as const) expect(answerFrom(q(budget), typed)).toEqual({ answer: n });
    for (const typed of ["lots", "1,5", "1.2.3", "12 EUR", "1e5", "0x10", "Infinity", "NaN", "-", ".", "9".repeat(30), "0.0000001", "1;alert(1)"]) expect(answerFrom(q(budget), typed)).toEqual({ problem: "This question asks for a number, like 1200 or 3.5." });
    expect(answerFrom(q(budget), "  ")).toEqual({ answer: undefined });
  });

  it("is one line of text, or one of the choices", () => {
    const words = q(questionSource({ ask: "Where?", name: "where", kind: "text", choices: [] }));
    expect(answerFrom(words, "Oslo\u202e\nname: x")).toEqual({ answer: "Oslo name: x" });
    expect(answerFrom(words, "42")).toEqual({ answer: "42" });
    expect(answerFrom(words, "x".repeat(201))).toHaveProperty("problem");
    expect(answerFrom(q(size), "Medium")).toEqual({ problem: "That is not one of the choices any more." });
    expect(answerFrom(q(size), "Small")).toEqual({ answer: "Small" });
  });

  it("is not a secret, also when only the question says so", () => {
    const wifi = q(questionSource({ ask: "Password for the wifi", name: "wifi", kind: "text", choices: [] }));
    expect(answerFrom(wifi, "correct-horse-9")).toHaveProperty("problem", expect.stringContaining("looks like a secret"));
    expect(answerFrom({ ...wifi, ask: "Which key?" }, "ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toHaveProperty("problem");
    expect(secretInPage({ title: "P", snippets: [text(budget.replace("```", "```").replace("kind: number", "kind: text\nanswer: ghp_abcdefghijklmnopqrstuvwxyz0123456789"))] })).toContain("looks like a secret");
  });

  it("that came as something else is shown and never given", () => {
    const wrong = budget.replace("kind: number", "kind: number\nanswer: lots");
    expect(q(wrong)).toMatchObject({ wrong: "lots" });
    expect(q(wrong).answer).toBeUndefined();
    expect(askedOn([text(wrong)], knows).values).toEqual(new Map([["budget", undefined]]));
  });
});

describe("a name", () => {
  it("follows the question and is free", () => {
    expect(nameFor("Budget for May", () => true)).toBe("budgetForMay");
    expect(nameFor("Budget", (n) => n !== "budget")).toBe("budget2");
    expect(nameFor("பட்ஜெட்", () => true)).toBe("answer");
    expect(nameFor("Table", (n) => !nameProblem(n, knows))).toBe("table2");
    expect(nameFor("Constructor", (n) => !nameProblem(n, knows))).toBe("constructor2");
  });

  it("is refused where scripts could not read it", () => {
    for (const n of ["constructor", "__proto__", "prototype", "let", "return", "table", "undefined", "print", "2x", "a b", "a.b", "", "x".repeat(41)]) expect(nameProblem(n, knows), n).not.toBe("");
    expect(nameProblem("budget", knows)).toBe("");
    expect(takenOn([script("const { budget: [a, ...budget] } = x", "s")], "budget")).toBe("A script here makes its own “budget”.");
    expect(takenOn([text(budget)], "budget")).toBe("Another question here is called “budget” too.");
    expect(takenOn([script("const y = budget; { let budget = 1 }", "s")], "budget")).toBe("");
  });

  it("that clashes gives scripts nothing, whoever put it there", () => {
    const at = askedOn([text(withAnswer(budget, 1), "a"), text(withAnswer(budget, 2), "b"), text(budget.replace("name: budget", "name: __proto__"), "c"), text(budget.replace("name: budget", "name: rows"), "d"), script("function rows() {}", "s")], knows);
    expect(at.values.size).toBe(0);
    expect([...at.problems]).toEqual([["a", "Another question here is called “budget” too."], ["b", "Another question here is called “budget” too."], ["c", "Scripts cannot use “__proto__” as a name."], ["d", "A script here makes its own “rows”."]]);
  });
});

describe("what a script gets", () => {
  const run = async (s: Session, source: string, given: Used) => { const { result } = await s.run(source, { given }); return result.ok ? result.value : result.error.message; };
  it("is the value there is now, to read and not to set", async () => {
    const s = new Session();
    expect(await run(s, "budget * 2", new Map([["budget", 600]]))).toBe(1200);
    expect(await run(s, "budget * 2", new Map([["budget", 700]]))).toBe(1400);
    expect(await run(s, "budget = 1", new Map([["budget", 700]]))).toBe('Assignment to constant variable "budget"');
    // In the place of a variable that a script left there, and gone with its question.
    expect(await run(s, "budget", new Map())).toBe("budget is not defined");
    await s.run("var budget = 5");
    expect(await run(s, "budget", new Map([["budget", 8]]))).toBe(8);
    expect(await run(s, "budget ?? 'none'", new Map([["budget", undefined]]))).toBe("none");
  });

  it("is never run", async () => {
    const s = new Session(), hostile = "1); inspect(1); throw new Error('ran'); (";
    expect(await run(s, "where", new Map([["where", hostile]]))).toBe(hostile);
    expect(await run(s, "where.constructor", new Map([["where", hostile]]))).toContain("not available");
  });

  it("reaches a notebook note that a page was kept as", async () => {
    const md = toMarkdown({ ...newPage("P"), snippets: [text(withAnswer(budget, 21)), script("budget * 2", "s")] }), s = new Session();
    expect((await runCells(s, cellsOf(md), async () => false, Date.now, answersOf(md, s))).cells).toMatchObject([{ status: "ok", value: "42" }]);
  });
});

describe("a result and the answers it was made with", () => {
  const page = (answer: Answer | undefined) => [text(withAnswer(budget, answer)), script("const total = budget * 2", "a"), script("total + 1", "b"), script("1 + 1", "c")];
  const by = (id: string, snippets: Snippet[], ran?: (id: string) => Used | undefined) => usedBy(snippets.find((s) => s.id === id) as Snippet, snippets, askedOn(snippets, knows), ran);
  it("knows what it comes from, also by way of another snippet", () => {
    const old = page(1200), now = askedOn(page(1500), knows);
    expect(by("a", old)).toEqual(new Map([["budget", 1200]]));
    expect(by("b", old)).toEqual(new Map([["budget", 1200]]));
    expect(by("c", old).size).toBe(0);
    expect(olderSaid(by("b", old), now)).toBe("Made with an older answer: “Budget for May” was 1,200 when this ran, and it is 1,500 now. Run the page again to use what is there now.");
    expect(olderSaid(by("b", old), askedOn(old, knows))).toBe("");
    expect(olderSaid(by("c", old), now)).toBe("");
    // Run by itself after the answer changed, it still stands on the total from before.
    expect(olderSaid(by("b", page(1500), (id) => (id === "a" ? by("a", old) : undefined)), now)).toContain("was 1,200 when this ran");
    expect(answersMark(by("b", old))).not.toBe(answersMark(by("b", page(1500))));
    expect(answersMark(by("c", old))).toBeUndefined();
  });

  it("says what there was no answer for, and what went", () => {
    const none = page(undefined);
    expect(missingSaid(by("a", none), askedOn(none, knows))).toBe("“Budget for May” has no answer yet, so this ran without it.");
    expect(olderSaid(by("a", none), askedOn(page(5), knows))).toContain("“Budget for May” had no answer when this ran, and it is 5 now.");
    expect(olderSaid(by("a", page(5)), askedOn(none, knows))).toContain("and it has no answer now.");
    expect(olderSaid(by("a", page(5)), askedOn(none.slice(1), knows))).toContain("“budget” was 5 when this ran, and scripts do not get it any more.");
  });
});
