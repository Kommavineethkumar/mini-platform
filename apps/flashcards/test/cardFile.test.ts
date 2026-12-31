import { describe, expect, it } from "vitest";
import { dateText } from "../src/days";
import { ALL_OTHERS, type CardTable, deckAnki, deckCsv, deckName, isAnkiPackage, openCards, readCards } from "../src/cardFile";
import { behindWords, freshCards, placeFor, planImport, seenIn } from "../src/importPlan";
import { type Card, nameProblem } from "../src/decks";
import { NEW_PLAN } from "../src/schedule";

const open = (name: string, text: string, header?: boolean): CardTable => { const t = openCards(name, text, header); if ("help" in t) throw new Error(t.help); return t; };
const sides = (t: CardTable, front?: number, back?: number) => readCards(t, front, back).cards.map((c) => [c.front, c.back]);
const card = (id: string, front: string, back: string, more: Partial<Card> = {}): Card => ({ id, front, back, plan: { ...NEW_PLAN }, ...more });

const DECKS = [
  { name: "Spanish: food", cards: [
    card("1-1", "el pan", "bread"), card("1-2", 'say "hola"', "two\nlines, with a comma"), card("1-3", "=1+1", "'-2"), card("1-4", "#tag", "\ttab"),
    card("1-5", "known", "x", { plan: { k: "review", step: 0, due: 20811, ivl: 12, ease: 2.35, reps: 7, lapses: 1 } }),
    card("1-6", "again", "x", { plan: { k: "learn", step: 1, due: 1798114800123, ivl: 3, ease: 1.3, reps: 9, lapses: 2 }, paused: true }),
  ] },
  { name: "=Maths", cards: [card("1-1", "a < b", "&amp; <b>not html</b>"), card("1-2", "same", "one"), card("1-3", "same", "two")] },
];
const plain = DECKS.flatMap((d) => d.cards.map((c) => ({ deck: d.name, front: c.front, back: c.back.trim() })));

describe("what goes out comes back", () => {
  it("as Mini's CSV, with how far each card is learned", () => {
    const table = open("Flashcards.csv", deckCsv(DECKS)), read = readCards(table);
    expect(table).toMatchObject({ kind: "mini", header: null });
    expect(read.cards.map(({ line: _l, paused, plan, ...c }) => ({ ...c, paused, plan }))).toEqual(DECKS.flatMap((d) => d.cards.map((c) => ({ deck: d.name, front: c.front, back: c.back.trim(), paused: c.paused, plan: c.plan }))));
    expect(read).toMatchObject({ left: [], progress: true });
  });
  it("as an Anki text file, words only", () => {
    const text = deckAnki(DECKS), table = open("Flashcards.txt", text), read = readCards(table);
    expect(text.split("\n").slice(0, 4)).toEqual(["#separator:tab", "#html:false", "#columns:Front\tBack\tDeck", "#deck column:3"]);
    expect(read.cards.map((c) => ({ deck: c.deck, front: c.front, back: c.back }))).toEqual(plain);
  });
  it("also when most cards hold a tab, as code does", () => {
    const one = [{ name: "Go", cards: [card("1-1", "if ok {\n\treturn\n}", "\\t is a tab,\tlike this")] }];
    expect(readCards(open("Flashcards.csv", deckCsv(one))).cards.map((c) => [c.deck, c.front, c.back])).toEqual([["Go", "if ok {\n\treturn\n}", "\\t is a tab,\tlike this"]]);
  });
  it("also a deck with two colons in its name, which is no deck inside a deck here", () => {
    const one = [{ name: "std::vector", cards: [card("1-1", "a", "b")] }];
    expect(readCards(open("Flashcards.csv", deckCsv(one))).cards[0]?.deck).toBe("std::vector");
    expect(readCards(open("other.csv", "deck,front,back\nSpanish::Food,el pan,bread")).cards[0]?.deck).toBe("Spanish: Food");
  });
  it("also when a spreadsheet wrote the days its own way", () => {
    const text = deckCsv(DECKS).replace(/2026-12-24|20\d\d-\d\d-\d\d(?=,)/g, (d) => d.split("-").reverse().join("/"));
    expect(readCards(open("x.csv", text)).cards.find((c) => c.front === "known")?.plan?.due).toBe(20811);
  });
  it("and when Excel named the mark between the cells on a line of its own", () => {
    const t = open("x.csv", "sep=;\r\nFront;Back\r\nhola;hi, there\r\nla sal;\r\n"), read = readCards(t);
    expect(t.header).toBe(true); expect(read.cards).toMatchObject([{ line: 3, front: "hola", back: "hi, there" }]); expect(read.left).toMatchObject([{ line: 4, text: "la sal" }]);
  });
  it("and in the order of day and month used where the person is, when no day in the file says which is which", () => {
    const text = "Deck,Front,Back,Paused,Stage,Due,Days between,Ease,Answers,Forgotten\nD,a,b,,Known,5/1/2027,12,2.5,3,0\n", due = () => dateText(readCards(open("x.csv", text)).cards[0]?.plan?.due ?? 0), here = globalThis as { miniHome?: { country?: string } };
    expect(due()).toBe("2027-01-05");
    try { here.miniHome = { country: "US" }; expect(due()).toBe("2027-05-01"); } finally { delete here.miniHome; }
  });
});

describe("Anki", () => {
  // Notes in Plain Text with "Include unique identifier", "Include deck name" and the others ticked, as Anki 2.1.54 and later write it.
  const NOTES = ["#separator:tab", "#html:true", "#guid column:1", "#notetype column:2", "#deck column:3", "#tags column:6",
    "Ab1&x\tBasic\tSpanish::Food\tel pan\tbread &amp; butter\tnoun food",
    "Ab2\tBasic\tSpanish::Food\t<div>uno</div><div>dos</div>\t\"one<br>\"\"two\"\"\"\t",
    "Ab3\tBasic\tSpanish::Verbs\t<img src=\"dog.jpg\">\tel perro\t",
    "Ab4\tBasic\tSpanish::Verbs\tcomer [sound:comer.mp3]\t<b>to eat</b>\t",
    "Ab5\tCloze\tGeography\t{{c1::Lima}} is the capital of {{c2::Peru::country}}\tSouth America\t"].join("\n");
  it("notes: decks, breaks, entities, gaps, and what is left behind", () => {
    const table = open("Selected Notes.txt", NOTES), read = readCards(table);
    expect(table.columns.map((c) => c.at)).toEqual([3, 4]);
    expect(read.cards.map((c) => [c.deck, c.front, c.back])).toEqual([
      ["Spanish: Food", "el pan", "bread & butter"], ["Spanish: Food", "uno\ndos", 'one\n"two"'], ["Spanish: Verbs", "comer", "to eat"],
      ["Geography", "[...] is the capital of Peru", "Lima is the capital of Peru\nSouth America"], ["Geography", "Lima is the capital of [country]", "Lima is the capital of Peru\nSouth America"],
    ]);
    expect(read.left).toEqual([{ line: 9, why: "picture", text: "el perro" }]);
    expect(behindWords(read, table.kind)).toBe("What does not come along: pictures and sounds, tags and when Anki would show each card next.");
  });
  it("cards: the back without the front again", () => {
    const text = '#separator:tab\n#html:true\n<style>.card{}</style>el pan\t"<style>.card{}</style>el pan\n\n<hr id=answer>\n\nbread"\n';
    expect(sides(open("Cards.txt", text))).toEqual([["el pan", "bread"]]);
  });
  it("a deck for the whole file, another separator, and names for the columns", () => {
    const t = open("a.txt", "#separator:Semicolon\n#html:false\n#deck:Facts\n#columns:Q;A;Extra\nwhat;that;more\n");
    expect(t.columns).toEqual([{ at: 0, name: "Q" }, { at: 1, name: "A" }, { at: 2, name: "Extra" }]);
    expect(readCards(t, 0, ALL_OTHERS).cards).toEqual([{ line: 5, deck: "Facts", front: "what", back: "that\nmore" }]);
    expect(openCards("a.txt", "#separator:Pipe\na|b")).toHaveProperty("help");
  });
  it("knows a package it cannot read", () => { expect(["a.apkg", "b.COLPKG", "c.txt"].map(isAnkiPackage)).toEqual([true, true, false]); });
});

describe("other files", () => {
  it("Quizlet: a tab between, no quoting, and a definition over two lines", () => {
    expect(sides(open("quizlet.txt", 'el pan\tbread\r\n"hola" (greeting)\thello\r\nla sal\tsalt\r\nnot sugar\r\n'))).toEqual([["el pan", "bread"], ['"hola" (greeting)', "hello"], ["la sal", "salt\nnot sugar"]]);
  });
  it("a CSV with names, whatever their order", () => {
    const t = open("words.csv", "id;Definition;Term;Tags\n1;bread;el pan;food\n2;;la sal;\n");
    expect(t).toMatchObject({ header: true, front: 2, back: 1, tagsAt: 3 });
    expect(readCards(t)).toMatchObject({ cards: [{ front: "el pan", back: "bread" }], left: [{ line: 3, why: "back", text: "la sal" }], tags: true });
  });
  it("a CSV without names: the first two columns, and the person can say otherwise", () => {
    const text = "Spanish,English,Note\nel pan,bread,x\n", t = open("words.csv", text);
    expect(t.header).toBe(false);
    expect(t.columns.map((c) => c.name)).toEqual(["Column 1: Spanish", "Column 2: English", "Column 3: Note"]);
    expect(sides(t)).toHaveLength(2);
    expect(sides(open("words.csv", text, true), 1, 2)).toEqual([["bread", "x"]]);
  });
  it("does not take a column that counts the rows for a side", () => {
    expect(open("w.csv", "1,das Brot,bread\n2,die Milch,milk\n")).toMatchObject({ front: 1, back: 2, header: false });
    expect(open("w.csv", "Nr,Wort,Englisch\n1,das Brot,bread\n2,die Milch,milk\n")).toMatchObject({ front: 1, back: 2, header: true });
    expect(open("w.csv", "7x8,56\n6x7,42\n")).toMatchObject({ front: 0, back: 1 });
  });
  it("a text file written by hand reads like a pasted list", () => {
    const t = open("list.txt", "Paris, the capital - France\nBerlin - Germany\nnothing here\n");
    expect(sides(t)).toEqual([["Paris, the capital", "France"], ["Berlin", "Germany"]]);
    expect(t.bad).toMatchObject([{ line: 3, why: "back" }]);
  });
});

describe("files that mean harm, or nothing", () => {
  it("says why instead of guessing", () => {
    for (const text of ["", "  \n", '{"cards":[]}', "just words\nmore words"]) { const t = openCards("x.csv", text); expect("help" in t || !readCards(t).cards.length).toBe(true); }
    expect(openCards("x.csv", "a,b\n".repeat(20_001))).toHaveProperty("help");
    expect(openCards("x.csv", "x".repeat(10 * 1024 * 1024 + 1))).toHaveProperty("help");
  });
  it("keeps formulas, tags, links and odd names as words", () => {
    const cards = readCards(open("x.csv", 'front,back,deck\n=cmd|1,<script>alert(1)</script>,__proto__\njavascript:alert(1),constructor,../../etc\n')).cards;
    expect(cards.map((c) => [c.front, c.back, c.deck])).toEqual([["=cmd|1", "<script>alert(1)</script>", "__proto__"], ["javascript:alert(1)", "constructor", "../../etc"]]);
    const plan = planImport(cards, { to: "file", otherwise: "x" }, [], new Map());
    expect(plan.groups.map((g) => g.name)).toEqual(["__proto__", "../../etc"]);
  });
  it("leaves out what is too long, and is done in time with a file made to be slow", () => {
    expect(readCards(open("x.csv", `front,back\n${"y".repeat(1001)},b\n`)).left).toMatchObject([{ why: "long" }]);
    const start = performance.now();
    for (const bad of [`#html:true\n${"{{c1::".repeat(300_000)}\tb`, `#html:true\n${"<!--".repeat(300_000)}`, `${'"'.repeat(1_000_000)}\tb`, `${'"a\t'.repeat(300_000)}`]) { const t = openCards("x.txt", bad); if (!("help" in t)) readCards(t); }
    expect(performance.now() - start).toBeLessThan(5000);
  });
  it("never lets a file set a number that is none", () => {
    const text = deckCsv([{ name: "D", cards: [card("1-1", "f", "b", { plan: { k: "review", step: 0, due: 20811, ivl: 12, ease: 2.35, reps: 7, lapses: 1 } })] }]).replace("12,2.35,7,1", "NaN,1e99,-5,x");
    expect(readCards(open("x.csv", text)).cards[0]?.plan).toMatchObject({ ivl: 1, ease: 3, reps: 0, lapses: 0 });
    expect(deckCsv([{ name: "D", cards: [card("1-1", "f", "b", { plan: { ...NEW_PLAN, k: "review", due: Number.MAX_SAFE_INTEGER } })] }])).toContain("Known,,");
  });
  it("a quote that never closes is said, and what came before is kept", () => {
    const t = open("x.csv", 'front,back\na,b\nc,"d\ne,f\n');
    expect(t.unclosedAt).toBe(3);
    expect(sides(t)).toEqual([["a", "b"]]);
  });
  it("cuts a deck's name to what a deck can have, and never through an emoji", () => {
    expect(deckName(`A :: ${"é".repeat(80)}`)).toHaveLength(60);
    expect(nameProblem(deckName("🎉".repeat(40)))).toBeNull();
    expect(deckName(`a${"🎉".repeat(40)}`)).toBe(`a${"🎉".repeat(29)}`);
    const shared = [{ id: "d_1", name: "🎉".repeat(30), team: { where: "Work" } }];
    expect(nameProblem(placeFor("🎉".repeat(30), shared).name)).toBeNull();
  });
});

describe("which cards are new", () => {
  const here = [card("1-1", "El  Pan", "bread")];
  it("goes by the front in the deck, and by both sides inside the file", () => {
    const { add, known } = freshCards([{ front: "el pan", back: "loaf" }, { front: "la sal", back: "salt" }, { front: "la sal", back: "the salt" }, { front: "LA SAL", back: "salt" }], seenIn(here));
    expect([add.map((c) => c.back), known]).toEqual([["salt", "the salt"], 2]);
  });
  it("finds a deck by its name, and says when there is no room", () => {
    const cards = Array.from({ length: 5001 }, (_, i) => ({ line: i, deck: "spanish", front: `f${i}`, back: "b" }));
    const plan = planImport(cards, { to: "file", otherwise: "x" }, [{ id: "d_1", name: "Spanish" }], new Map([["d_1", here]]));
    expect(plan.groups.map((g) => [g.id, g.name])).toEqual([["d_1", "Spanish"]]);
    expect(plan.problem).toContain("5,000");
    const many = cards.slice(0, 201).map((c, i) => ({ ...c, deck: `deck ${i}` }));
    expect(planImport(many, { to: "file", otherwise: "x" }, [], new Map()).problem).toContain("200 decks");
  });
});
