import { afterEach, describe, expect, it, vi } from "vitest";
import { compare, comparedLine } from "../src/compare";
import { applyStep, change, finder, howMany, plainOrder, type Step, type StepName, stepProblem, stepTitle, TOOLS } from "../src/core";
import { charactersOf, count, countLine, linesLeft, notSpaces, readingTime, sentencesOf, wordsOf } from "../src/count";

const run = (name: StepName, text: string, more: Partial<Step> = {}) => applyStep(text, { do: name, ...more }, "en");
afterEach(() => vi.unstubAllGlobals());

describe("tidy", () => {
  it("takes out extra spaces, spare empty lines and spaces nobody sees", () => {
    expect(run("spaces", "  a \t b\u00a0 c \n\n\n\n d\u200b  \n")).toBe("a b c\n\nd");
  });
  it("keeps the joiners that Hindi and emoji are written with", () => {
    expect(run("spaces", "क्\u200dष  👩\u200d💻")).toBe("क्\u200dष 👩\u200d💻");
  });
  it("removes empty lines", () => expect(run("blank", "a\n \n\nb")).toBe("a\nb"));
  it("joins the broken lines of a paragraph, mends a cut word, and keeps paragraphs and lists", () => {
    expect(run("join", "This is an exam-\nple of a\nbroken text.\n\n\nNext part\ngoes on.\n- one\n- two\nmore")).toBe("This is an example of a broken text.\n\nNext part goes on.\n- one\n- two more");
  });
  it("puts no space where the language writes none", () => {
    expect(run("join", "これは日本語の\n文章です。\n次の行「あ」\n終わり")).toBe("これは日本語の文章です。次の行「あ」終わり");
    expect(run("join", "这是，\n一行\n\nสวัส\nดี")).toBe("这是，一行\n\nสวัสดี");
    expect(run("join", "東京\nTokyo\n大阪")).toBe("東京 Tokyo 大阪"); expect(run("join", "한국어\n문장")).toBe("한국어 문장");
  });
  it("leaves a dash before a capital alone", () => expect(run("join", "Smith-\nJones")).toBe("Smith- Jones"));
  it("turns quote marks straight and curly", () => {
    expect(run("curly", "\"It's 'fine',\" she said ('90s)")).toBe("“It’s ‘fine’,” she said (’90s)");
    expect(run("straight", "“It’s ‘fine’,” „ja“")).toBe("\"It's 'fine',\" \"ja\"");
  });
});

describe("lines", () => {
  it("sorts as a person would: accents beside their letter, numbers by size", () => {
    expect(run("sort", "zebra\nÉcole\napple 10\n\neau\napple 9")).toBe("apple 9\napple 10\neau\nÉcole\nzebra");
  });
  it("sorts Hindi and Tamil, and takes the order of the person's language", () => {
    expect(applyStep("ख\nक\nग", { do: "sort" }, "hi")).toBe("क\nख\nग");
    expect(applyStep("z\nä", { do: "sort" }, "sv")).toBe("z\nä");
  });
  it("sorts the same way on a computer that knows no language, and with a language name nobody knows", () => {
    expect(["zebra", "École", "apple 10", "eau", "apple 9"].sort(plainOrder)).toEqual(["apple 9", "apple 10", "eau", "École", "zebra"]);
    expect(applyStep("b\na", { do: "sort" }, "not a language")).toBe("a\nb");
    vi.stubGlobal("Intl", undefined);
    expect(applyStep("b2\na\nb10", { do: "sort" })).toBe("a\nb2\nb10");
  });
  it("sorts lines that are only numbers by their value, also below zero", () => {
    expect(run("sort", "-5\n3\n1,250\n-10\n1.5\n1.25\n−7")).toBe("-10\n−7\n-5\n1.25\n1.5\n3\n1,250");
    expect(run("sort", "1,5\n1.250,50\n-3\n1,25")).toBe("-3\n1,25\n1,5\n1.250,50");
    expect(run("sort", "1.10 b\n1.9 a")).toBe("1.9 a\n1.10 b"); // a chapter, not a sum
  });
  it("removes repeated lines, keeps the first and the empty lines", () => {
    expect(run("unique", "milk\n\nBread\nmilk \n\ncafe\u0301\ncafé")).toBe("milk\n\nBread\n\ncafe\u0301");
  });
  it("takes Milk for a repeat of milk, but a link only letter for letter", () => {
    expect(run("unique", "Milk\nmilk\nÉclair\néclair\nhttps://a.in/Xy\nhttps://a.in/xy")).toBe("Milk\nÉclair\nhttps://a.in/Xy\nhttps://a.in/xy");
  });
  it("takes the boxes of a checklist off too, and leaves brackets that are none", () => {
    expect([run("flip", "\na\n\nb\nc\n\n"), change("b\nc\na", [{ do: "sort" }, { do: "flip" }])]).toEqual(["c\nb\n\na", "c\nb\na"]);
    expect(run("unmark", "- [ ] milk\n* [x] eggs\n☐ tea\n- [1] note\n[ ] alone")).toBe("milk\neggs\ntea\n[1] note\n[ ] alone");
  });
  it("numbers lines, and takes numbers and bullets off again", () => {
    expect(run("number", "a\n\n b")).toBe("1. a\n\n2. b");
    expect(run("unmark", run("number", "a\n".repeat(12_000)))).toBe("a\n".repeat(12_000));
    expect(run("unmark", "1. a\n2) b\n- c\n• d\n१. e\n3.5 kg\n-5 degrees")).toBe("a\nb\nc\nd\ne\n3.5 kg\n-5 degrees");
  });
  it("takes off the marks that Google Docs, Word and slides copy along", () => {
    expect(run("unmark", "● one\n○ two\n■ three\n◦ four\n· five\n\uF0B7 six")).toBe("one\ntwo\nthree\nfour\nfive\nsix");
    expect(run("join", "● one\ntwo\n● three")).toBe("● one two\n● three");
  });
  it("makes a comma list and back, also of lines that hold a comma", () => {
    expect(run("comma", "a\n b \n\nc,")).toBe("a, b, c");
    expect(run("split", "a, b,, c")).toBe("a\nb\nc");
    const names = "Rao, Meera\nLee, Sam";
    expect(run("comma", names)).toBe("Rao, Meera; Lee, Sam");
    expect(run("split", run("comma", names))).toBe(names);
  });
  it("adds words in front of each line and behind it, and leaves empty lines empty", () => {
    expect(run("add", "milk\n\n bread", { find: "- [ ] " })).toBe("- [ ] milk\n\n- [ ]  bread"); expect(run("add", "a\nb", { find: "'", with: "'," })).toBe("'a',\n'b',");
    expect([stepTitle({ do: "add", find: "> " }), stepTitle({ do: "add", with: ";" }), stepTitle({ do: "add", find: "(", with: ")" })]).toEqual(["Add “> ” in front", "Add “;” behind", "Add “(” in front and “)” behind"]);
    expect(stepProblem({ do: "add" })).toContain("Say what to add"); expect(stepProblem({ do: "add", with: "x" })).toBeNull();
  });
  it("keeps a number with a comma whole in a list, and takes a tight list of numbers apart", () => {
    expect(run("split", "1,000 apples, 2 pears, 12,5 kg")).toBe("1,000 apples\n2 pears\n12\n5 kg");
    expect(run("split", "100,200,300")).toBe("100\n200\n300"); expect(run("split", "a,b, 1,250,000")).toBe("a\nb\n1,250,000");
  });
  it("keeps only lines with the words, whatever their capitals, or only as a whole word", () => {
    expect(run("keep", "Art\nstart\nnone", { find: "art" })).toBe("Art\nstart");
    expect(run("keep", "Art\nstart\nnone", { find: "art", wholeWords: true })).toBe("Art");
  });
});

describe("letters", () => {
  it("writes a capital where a sentence starts, keeps NASA and iPhone, and lowers a shouted text", () => {
    expect(run("sentence", "hello There. how Is NASA? \"fine\", i'm on my iPhone\nnew line")).toBe("Hello there. How is NASA? \"Fine\", I'm on my iPhone\nNew line");
    expect(run("sentence", "STOP NOW. GO HOME.")).toBe("Stop now. Go home.");
  });
  it("writes a lone i as I in English only: it is “the” in Italian and “and” in Polish", () => {
    expect(applyStep("leggo i libri. PSY i koty", { do: "sentence" }, "it")).toBe("Leggo i libri. PSY i koty");
    expect(applyStep("PSY I KOTY", { do: "sentence" }, "pl-PL")).toBe("Psy i koty");
    expect(applyStep("What I said", { do: "sentence" }, "it")).toBe("What I said");
    expect(applyStep("so i said", { do: "sentence" }, "en-IN")).toBe("So I said"); expect(applyStep("so i said", { do: "sentence" })).toBe("So I said");
  });
  it("makes one capital of a joined letter, as text from a PDF has them", () => {
    expect(run("sentence", "ﬁrst things")).toBe("First things"); expect(run("title", "ﬁve ﬂat ﬃns")).toBe("Five Flat Ffins");
    expect(run("title", "e\u0301lan ǆep")).toBe("E\u0301lan Ǆep");
  });
  it("does not start a sentence inside 3.5 or e.mail", () => expect(run("sentence", "it is 3.5 km. ok")).toBe("It is 3.5 km. Ok"));
  it("does not start a sentence after e.g., i.e. or vs.", () => {
    expect(run("sentence", "bring fruit, e.g. apples, i.e. (not nuts). cats vs. dogs. ok")).toBe("Bring fruit, e.g. apples, i.e. (not nuts). Cats vs. dogs. Ok");
    expect(run("sentence", "see the canvas. it is new. e.g. this\nvs. them")).toBe("See the canvas. It is new. E.g. this\nVs. them");
  });
  it("writes Title Case with small words small, but not at the ends", () => {
    expect(run("title", "the lord of the rings\nwhat to look for")).toBe("The Lord of the Rings\nWhat to Look For");
    expect(run("title", "élan and o'brien's day")).toBe("Élan and O'brien's Day");
  });
  it("leaves links, email addresses and names like @asha as they are", () => {
    const t = "read https://a.in/list/Abc?a=1. then mail asha@example.in! ask @meera\nwww.shop.in/tea";
    expect(run("sentence", t)).toBe("Read https://a.in/list/Abc?a=1. Then mail asha@example.in! Ask @meera\nwww.shop.in/tea");
    expect(run("title", t)).toBe("Read https://a.in/list/Abc?a=1. Then Mail asha@example.in! Ask @meera\nwww.shop.in/tea");
    expect(run("upper", "see https://a.in/Abc now")).toBe("SEE https://a.in/Abc NOW");
    expect(run("lower", "SEE https://a.in/Abc or ASHA@Example.in")).toBe("see https://a.in/Abc or asha@example.in");
    expect(run("sentence", "GO TO https://a.in/tea NOW")).toBe("Go to https://a.in/tea now");
  });
  it("is quick with a long text that has no spaces", () => {
    const from = performance.now(), long = "字".repeat(200_000);
    for (const s of ["sentence", "title", "upper", "lower", "unique"] as const) expect(run(s, long)).toBe(long);
    expect(performance.now() - from).toBeLessThan(5000); // a few milliseconds alone; a slip to squared time takes minutes
  });
  it("leaves no stray dot of a Turkish İ behind in another language, and keeps the İ a word begins with", () => {
    expect(run("lower", "İSTANBUL")).toBe("istanbul"); expect(run("sentence", "İSTANBUL. İZMİR")).toBe("İstanbul. İzmir"); expect(run("title", "I\u0307ZMI\u0307R")).toBe("İzmir");
    expect(applyStep("İZMİR IŞIK", { do: "lower" }, "tr")).toBe("izmir ışık"); expect(applyStep("izmir ışık", { do: "title" }, "tr")).toBe("İzmir Işık");
    expect("İstanbul, istanbul, I\u0307STANBUL".match(finder("istanbul", true))).toHaveLength(3); expect("naïf".match(finder("nai"))).toBeNull();
  });
  it("writes no capital in the middle of Georgian, which has them for whole words only", () => {
    expect(run("sentence", "ეს არის. მეორე")).toBe("ეს არის. მეორე"); expect(run("title", "ეს არის")).toBe("ეს არის");
  });
  it("changes capitals in the person's language and leaves other scripts alone", () => {
    expect(applyStep("iş", { do: "upper" }, "tr")).toBe("İŞ");
    expect(run("upper", "straße नमस्ते வணக்கம் 🙂")).toBe("STRASSE नमस्ते வணக்கம் 🙂");
    expect(run("lower", "ÀB")).toBe("àb");
  });
});

describe("find and replace", () => {
  it("takes the words as they are, not as a pattern", () => {
    expect(run("replace", "a.b a-b (1+1) $5", { find: "a.b", with: "$&" })).toBe("$& a-b (1+1) $5");
    for (const find of ["(1+1)", "a-b", "[x]", "\\", "/", "$5", "^", "{2}"]) expect(run("replace", `<${find}>`, { find, with: "ok" })).toBe("<ok>");
  });
  it("finds a letter with its accent however it is stored, and never half of one", () => {
    const two = "cafe\u0301", one = "caf\u00e9";
    for (const find of [one, two]) { expect(run("replace", `${one} ${two}`, { find, with: "tea" }), find).toBe("tea tea"); expect(run("keep", `${two}\ncafe`, { find })).toBe(two); expect(howMany(`${one} ${two}`, { do: "replace", find, wholeWords: true })).toBe(2); }
    expect(run("replace", `${two} cafe`, { find: "cafe", with: "bar" })).toBe(`${two} bar`);
    expect(run("replace", "हिन्दी", { find: "हिन्द", with: "X" })).toBe("Xी");
  });
  it("finds whole words in any script", () => {
    expect(run("replace", "art start Art, art's", { find: "art", with: "X", wholeWords: true })).toBe("X start X, X's");
    expect(run("replace", "राम रामायण राम।", { find: "राम", with: "X", wholeWords: true })).toBe("X रामायण X।");
    expect(howMany("milk Milk milky", { do: "replace", find: "milk" })).toBe(3);
  });
});

describe("steps", () => {
  it("runs each on what the one before made, and reads line breaks from Windows", () => {
    expect(change("  b\r\na \r\nb", [{ do: "spaces" }, { do: "sort" }, { do: "unique" }, { do: "comma" }])).toBe("a, b");
  });
  it("takes the line ends of slides, PDFs and chats for line ends", () => {
    expect(change("c\u2028a\u000bb", [{ do: "sort" }])).toBe("a\nb\nc"); expect(change("a  \u2029b", [{ do: "spaces" }])).toBe("a\nb");
    expect(count("a\u2028b").lines).toBe(2); expect(linesLeft("a\u2028b", "a")).toBe("1 line, 1 fewer");
  });
  it("says each step in words and what is wrong with one", () => {
    for (const t of Object.values(TOOLS).flat()) expect(stepTitle({ do: t.do })).toBe(t.title);
    expect(stepTitle({ do: "replace", find: "a", with: "b", wholeWords: true })).toBe("Replace “a” with “b”, whole words");
    expect(stepTitle({ do: "replace", find: "x".repeat(50) })).toBe(`Remove “${"x".repeat(23)}…”`);
    expect(stepProblem({ do: "replace" })).toBe("Say what to find.");
    expect(stepProblem({ do: "dance" as StepName })).toMatch(/no step called “dance”/);
    expect(stepProblem({ do: "sort" })).toBeNull();
  });
  it("leaves an empty text empty", () => {
    for (const t of Object.values(TOOLS).flat()) expect(applyStep("", { do: t.do })).toBe("");
  });
});

describe("count", () => {
  it("counts words, characters, sentences, lines and the longest words", () => {
    const c = count("Dr. Rao paid 3.50 for well-known tea. Was it good? Yes…\nIt's fine");
    expect(c).toMatchObject({ words: 13, sentences: 4, lines: 2, minutes: 0 });
    expect(c.longest[0]).toBe("well-known");
    expect(countLine(count("Hello there."))).toBe("2 words, 12 characters, 1 sentence, under a minute to read");
  });
  it("counts Hindi, Tamil and Thai words, and the danda as the end of a sentence", () => {
    expect(wordsOf("नमस्ते दुनिया")).toHaveLength(2);
    expect(wordsOf("வணக்கம் உலகம்")).toHaveLength(2);
    expect(wordsOf("สวัสดีครับ").length).toBeGreaterThan(0);
    expect(sentencesOf("यह एक है। यह दो है।")).toBe(2);
  });
  it("counts what a person sees as one character, with or without the computer's help", () => {
    const seen = "né👩‍💻🇮🇳👍🏽";
    expect(charactersOf(seen)).toBe(5);
    vi.stubGlobal("Intl", {});
    expect(charactersOf(seen)).toBe(5);
    expect(wordsOf("你好 world")).toEqual(["你", "好", "world"]);
  });
  it("counts the characters without spaces too", () => {
    const of = (t: string) => notSpaces(t, count(t).characters);
    expect([of("a b\r\nc"), of("👍🏽 é\u00a0e\u0301"), of("")]).toEqual([3, 3, 0]);
  });
  it("takes accents and vowel signs for no letters when it looks for the longest words", () => {
    expect(count("e\u0301e\u0301e\u0301e\u0301 abcdef éééé").longest).toEqual(["abcdef", "e\u0301e\u0301e\u0301e\u0301"]);
  });
  it("says how long it takes to read", () => {
    expect(readingTime(count(""))).toBe("nothing to read");
    expect(readingTime(count("word ".repeat(230)))).toBe("about 1 minute to read");
    expect(readingTime(count("word ".repeat(700)))).toBe("about 3 minutes to read");
    expect(readingTime(count("word ".repeat(230 * 150)))).toBe("about 3 hours to read");
  });
  it("names no web address among the longest words", () => {
    expect(count("See https://example.com/a-long-address-here please").longest).toEqual(["please", "See"]);
  });
});

describe("compare", () => {
  const side = (a: string, b: string, gone: "added" | "removed") => compare(a, b).parts.filter((p) => p.kind !== gone).map((p) => p.text).join("");
  it("marks the words that changed, a run of them together", () => {
    const c = compare("The meeting is on Monday at ten.", "The meeting is on Tuesday at ten.");
    expect(c.parts).toEqual([{ kind: "same", text: "The meeting is on " }, { kind: "removed", text: "Monday" }, { kind: "added", text: "Tuesday" }, { kind: "same", text: " at ten." }]);
    expect(comparedLine(c)).toBe("1 word added, 1 taken away");
    expect(compare("a red car", "a big blue car").parts.filter((p) => p.kind === "added").map((p) => p.text.trim())).toEqual(["big blue"]);
  });
  it("gives back both texts whole, however they differ", () => {
    const words = "one two three four five six".split(" ");
    for (let i = 0; i < 60; i++) {
      const make = (k: number) => Array.from({ length: 12 }, (_, j) => words[(i * k + j * j * k) % 6]).join(" ");
      const a = make(3 + (i % 5)), b = make(1 + (i % 7));
      if (side(a, b, "added") !== a || side(a, b, "removed") !== b) throw new Error(`${a} / ${b}`);
    }
    expect(side("", "new", "removed")).toBe("new");
  });
  it("keeps an emoji or a flag whole, also when only a part of it changed", () => {
    for (const [a, b] of [["👩\u200d💻", "👩\u200d🔬"], ["🇫🇷", "🇫🇮"], ["👍🏽", "👍🏿"], ["1️⃣", "2️⃣"]] as const) expect(compare(`so ${a} !`, `so ${b} !`).parts.map((p) => p.text), a).toEqual(["so ", a, b, " !"]);
    expect(comparedLine(compare("ok 👍🏽", "ok 👍🏿"))).toBe("Only spaces or marks differ");
  });
  it("says when nothing or only a mark differs", () => {
    expect(comparedLine(compare("same", "same"))).toBe("The two texts are the same");
    expect(comparedLine(compare("same.", "same!"))).toBe("Only spaces or marks differ");
  });
  it("takes a word for the same however its accent is stored", () => {
    expect(comparedLine(compare("cafe\u0301 au lait", "café au lait"))).toBe("The two texts are the same");
    expect(compare("un cafe\u0301 noir", "mon café blanc")).toMatchObject({ added: 2, removed: 2 });
  });
  it("shows texts with nothing in common as one change, without a long wait", () => {
    const a = Array.from({ length: 6000 }, (_, i) => `a${i}`).join(" "), b = Array.from({ length: 6000 }, (_, i) => `b${i}`).join("\n");
    const c = compare(a, b);
    expect(c).toMatchObject({ rough: true, added: 6000, removed: 6000 });
  });
});

it("is quick with thousands of empty lines, full stops or lines of one paragraph in a row", () => {
  const lines = `a${"\n".repeat(60_000)}b`, dots = `${".".repeat(60_000)}a. b${" .".repeat(30_000)}`, from = performance.now();
  expect(run("flip", ` \n\n${lines}\n \n`)).toBe(`b${"\n".repeat(60_000)}a`);
  expect(sentencesOf(dots)).toBe(2);
  expect(run("join", "a b\n".repeat(60_000))).toHaveLength(60_000 * 4 - 1);
  expect(performance.now() - from).toBeLessThan(2000); // a few milliseconds alone; squared time takes ten seconds and more
}, 60_000);

it("takes a text of a million characters through steps and the count in a moment", () => {
  const text = "Some  words of a longer text, with “quotes”.\n".repeat(23_000), from = performance.now();
  const out = change(text, [{ do: "spaces" }, { do: "sentence" }, { do: "sort" }, { do: "unique" }]);
  expect(out).toBe("Some words of a longer text, with “quotes”.");
  expect(count(text).words).toBe(184_000);
  expect(performance.now() - from).toBeLessThan(20_000); // about a second alone; a busy computer takes longer, a slip to squared time takes minutes
}, 30_000);
