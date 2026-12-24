// What counts as found, in every way of writing, and the line that is shown.
import { describe, expect, it } from "vitest";
import { judge } from "../src/core/judge";
import { askedFor, bestPassage, fold, foldWithPlaces, lineAround, marksIn, NEAR, passageIn, placesOf } from "../src/core/match";
import { entriesOf, has, makePack, PACK_BYTES, PACK_MOST, wordsOf } from "../src/core/pack";

const marks = (text: string, typed: string) => marksIn(text, typed).map((m) => text.slice(m.from, m.to));
const NOW = 1_800_000_000_000, DAY = 86_400_000;

describe("finding words", () => {
  it("as the start of a word, whatever the case and the accents", () => {
    expect(marks("The Limpets climb; a glimpse of a limp", "limp")).toEqual(["Limp", "limp"]);
    expect(marks("Café, cafe\u0301 and CAFÉS", "cafe")).toEqual(["Café", "cafe\u0301", "CAFÉ"]);
    expect(marks("Øresund, Łódź, Straße, İstanbul, ΟΔΟΣ", "oresund lodz strasse istanbul οδος")).toEqual(["Øresund", "Łódź", "Straße", "İstanbul", "ΟΔΟΣ"]);
    expect(marks("Мой мои, ёлка", "мой елка")).toEqual(["Мой", "ёлка"]);
    expect(marks("ＡＢＣ and ﬁne", "abc fine")).toEqual(["ＡＢＣ", "ﬁne"]);
    expect(marks("مُدَوَّنة البحر", "مدونة")).toEqual(["مُدَوَّنة"]);
  });
  it("in quotes as they stand, over what is between words but not over paragraphs", () => {
    expect(marks("A home-scar. Home  scars! home is a scar. scar home", '"home scar"')).toEqual(["home-scar", "Home  scar"]);
    expect(marks("A home scar and homely scars", "“home scar”")).toEqual(["home scar"]);
    expect(marks("so home\nscar", '"home scar"')).toEqual([]);
    expect(marks("so home\ufffcscar", '"home scar"')).toEqual([]);
    expect(marks("on its way home sc", '"home sc')).toEqual(["home sc"]);
    expect(marks("Don't stop l’amour", "don't amour")).toEqual(["Don't", "amour"]);
  });
  it("in scripts with their own signs", () => {
    expect(marks("மாலையில் மழை வந்தது, மழைக்காலம்", "மழை")).toEqual(["மழை", "மழை"]);
    expect(marks("மழை", "மழ")).toEqual(["மழை"]); // a letter is marked with its sign
    expect(marks("மாழ மழு", "மழை")).toEqual([]); // and another sign is another letter
    expect(marks("वह हिन्दी में लिखता है", "हिन्दी लिख")).toEqual(["हिन्दी", "लिख"]);
    expect(marks("서울에서 온 편지", "서울 편지")).toEqual(["서울", "편지"]);
    expect(marks("서울".normalize("NFD"), "서울")).toEqual(["서울".normalize("NFD")]);
  });
  it("anywhere in scripts without spaces", () => {
    expect(marks("雨の日の本棚とガラス", "本棚")).toEqual(["本棚"]);
    expect(marks("雨の日のｶﾞﾗｽ", "ガラス")).toEqual(["ｶﾞﾗｽ"]);
    expect(marks("我们在北京大学学习", "北京 学习")).toEqual(["北京", "学习"]);
    expect(marks("น้ำท่วมกรุงเทพมหานคร", "กรุงเทพ")).toEqual(["กรุงเทพ"]);
    expect(marks("น้ำท่วม", "น้ำ")).toEqual(["น้ำ"]);
    expect(marks("用iPhone拍照", "iphone拍")).toEqual(["iPhone拍"]);
  });
  it("reads what is typed as words, never as a pattern, and only so much of it", () => {
    for (const typed of ["(a+)+$", "[", "\\", "a{1,99999}", "$&", ".*", "\ud800", "\u0301", '"', '""', "", "  ", "!?"]) expect(() => marks("(a+)+$ [x] a{1,9} \ud800", typed), typed).not.toThrow();
    expect(askedFor(".* ( \" ").all).toEqual([]);
    expect(marks("abc", ".*")).toEqual([]);
    expect(askedFor("a b c d e f g h i j k l m n o p").all).toHaveLength(12);
    expect(askedFor("tide tide TIDE").all).toHaveLength(1);
    expect(askedFor("x".repeat(100_000)).all[0]?.pieces[0]?.text).toHaveLength(200);
  });
  it("goes back to the very place, whatever is around it", () => {
    for (const [t, end] of [["Cafe\u0301 ½ ﬁ 😀 ǅ ẞ İ x", "x"], ["a ½ é", "é"], ["น้ำ क़लम மொழி", "ழி"], ["أحمد آ ﷺ y", "y"], ["서울 ｶﾞ", "ｶﾞ"], ["a 😀 e\u0301", "e\u0301"], ["x 𠮷", "𠮷"]] as const) {
      const f = foldWithPlaces(t), z = f.text.length;
      expect(f.text, t).toBe(fold(t));
      expect(t.slice(f.start(z - 1), f.end(z)), t).toBe(end);
    }
  });
  it("is quick with a hostile text", () => {
    const at = performance.now();
    for (const t of ["a".repeat(100_000), "a ".repeat(50_000), "\u0301".repeat(50_000), "雨".repeat(50_000), "é".repeat(50_000), "home ".repeat(20_000)]) for (const q of ["a", "aaaa", "雨雨雨", '"home home home scar"', "é"]) { marksIn(t, q); passageIn(t, q); }
    expect(performance.now() - at).toBeLessThan(8000);
  });
});

describe("the line and the passage", () => {
  const passage = (text: string, typed: string) => { const { all } = askedFor(typed), f = fold(text), p = bestPassage(all.flatMap((w, i) => placesOf(f, w, i))); return p && text.slice(p.from, p.to); };
  it("is where most of the words stand closest together", () => {
    expect(passage(`home. ${"x ".repeat(200)}a limpet far from home. Its home scar: the limpet is home`, "limpet home")).toBe("limpet is home");
    expect(passage(`one ${"x ".repeat(NEAR)} two`, "one two")).toBe("one");
    expect(passage("nothing", "limpet")).toBeNull();
  });
  it("starts a little before, cut between words, and says so", () => {
    const text = `First of all. ${"Some words of no weight here. ".repeat(5)}Now the limpet goes home at last, and ${"so on and on ".repeat(30)}`;
    const at = text.indexOf("limpet"), line = lineAround(text, at, at + 6);
    expect(line).toMatch(/^Now the limpet goes home/);
    expect(line).toMatch(/ on…$|so…$|and…$/);
    expect(line.length).toBeLessThan(200);
    expect(lineAround("aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj limpet", 50, 56)).toBe("…dddd eeee ffff gggg hhhh iiii jjjj limpet");
    expect(lineAround("A limpet.", 2, 8)).toBe("A limpet.");
    // A paragraph's end is the line's end.
    expect(lineAround("The limpet drinks the water and learns to hold on tight.\nTuesday\nNothing", 4, 10)).toBe("The limpet drinks the water and learns to hold on tight.");
    const ja = `${"春の海".repeat(40)}本棚${"秋の山".repeat(60)}`, j = ja.indexOf("本棚");
    expect(lineAround(ja, j, j + 2)).toMatch(/^….{10,25}本棚.{40,}…$/u);
    for (const t of ["😀".repeat(200)]) expect(lineAround(t, 200, 202)).not.toMatch(/^…[\udc00-\udfff]|[\ud800-\udbff]…$/);
  });
  it("takes a reader past the title when the text has the words too", () => {
    const text = "Limpet home\ufffcA limpet. Later the limpet goes home.";
    expect(passageIn(text, "limpet home", 12)).toBe(text.indexOf("limpet goes"));
    expect(passageIn("Limpet home\ufffcNothing", "limpet home", 12)).toBe(0);
    expect(passageIn("Nothing", "limpet")).toBe(-1);
  });
});

describe("which is better", () => {
  const score = (o: Partial<Parameters<typeof judge>[0]>, typed: string) => judge({ title: "A page", site: "River Notes", text: "", at: NOW, ...o }, askedFor(typed), NOW)?.score ?? -1;
  it("title over text, close over far, a whole word over its start, newer a little over older", () => {
    expect(score({ title: "The limpet" }, "limpet")).toBeGreaterThan(score({ text: "limpet ".repeat(99) }, "limpet"));
    expect(score({ text: "the limpet goes home" }, "limpet home")).toBeGreaterThan(score({ text: `limpet ${"x ".repeat(40)} home` }, "limpet home"));
    expect(score({ text: `limpet ${"x ".repeat(40)} home` }, "limpet home")).toBeGreaterThan(score({ text: `limpet ${"x ".repeat(400)} home` }, "limpet home"));
    expect(score({ text: "a limp" }, "limp")).toBeGreaterThan(score({ text: "a limpet" }, "limp"));
    expect(score({ text: "a limpet" }, "limpet")).toBeGreaterThan(score({ text: "a limpet", at: NOW - 200 * DAY }, "limpet"));
    expect(score({ title: "Limpets", at: NOW - 3000 * DAY }, "limpet")).toBeGreaterThan(score({ text: "a limpet" }, "limpet"));
  });
  it("needs every word, and takes its site and author as help", () => {
    expect(score({ text: "a limpet" }, "limpet home")).toBe(-1);
    expect(score({ text: "a limpet" }, "limpet river")).toBeGreaterThan(0);
    expect(judge({ title: "A", site: "", author: "Mara Lind", text: "", at: NOW }, askedFor("mara"), NOW)).toMatchObject({ byAuthor: true });
    expect(judge({ title: "The limpet", site: "", text: "The Limpet It looks at a limpet.", at: NOW }, askedFor("limpet"), NOW)?.line).toBe("It looks at a limpet.");
  });
});

describe("the kept words", () => {
  const text = (id: string, t: string) => ({ entry: { id, version: "1", at: 1000, title: `T ${id}` }, text: t });
  const who = (p: ReturnType<typeof makePack>, typed: string, whole = false) => { const h = has(p, askedFor(typed).all[0]?.pieces[0] ?? { text: "", dense: false }, whole); return h ? entriesOf(p).filter((_, i) => h[i]).map((e) => e.id) : []; };
  it("say which articles have a word", () => {
    const p = makePack([text("a", "The limpet, limp"), text("b", "Climb the limb"), text("c", "雨の日の本棚 😀 𠮷野家")]);
    expect(who(p, "lim")).toEqual(["a", "b"]);
    expect(who(p, "limp")).toEqual(["a"]);
    expect(who(p, "lim", true)).toEqual([]);
    expect(who(p, "climb", true)).toEqual(["b"]);
    expect(who(p, "本棚")).toEqual(["c"]);
    expect(who(p, "棚")).toEqual(["c"]);
    expect(who(p, "日の本棚")).toEqual(["c"]);
    expect(who(p, "本日")).toEqual([]);
    expect(who(p, "𠮷野")).toEqual(["c"]);
    expect(who(p, "zz")).toEqual([]);
    expect(JSON.parse(JSON.stringify(p))).toEqual(p);
  });
  it("keep what did not change, and let go of the rest", () => {
    const old = makePack([text("a", "one shared"), text("b", "two shared"), text("c", "three shared")]);
    const p = makePack([text("d", "four shared")], old, new Set(["a", "c"]));
    expect(entriesOf(p).map((e) => e.id)).toEqual(["a", "c", "d"]);
    expect([who(p, "one"), who(p, "two"), who(p, "three"), who(p, "four"), who(p, "shared")]).toEqual([["a"], [], ["c"], ["d"], ["a", "c", "d"]]);
  });
  it("name what does not fit instead of losing it", () => {
    let n = 0;
    const long = () => Array.from({ length: 30_000 }, () => `w${(n++).toString(36)}x`).join(" ");
    const p = makePack([text("a", long()), text("b", long()), text("c", long()), text("d", long()), text("e", "short")]);
    expect(p.over?.length).toBeGreaterThan(0);
    expect(p.over).not.toContain("a");
    expect(entriesOf(p).map((e) => e.id)).toContain("e");
    expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThan(PACK_BYTES * 1.1);
    const many = makePack(Array.from({ length: PACK_MOST + 3 }, (_, i) => text(`n${i}`, `word${i} all`)));
    expect(many.over).toHaveLength(3);
    expect(who(many, "all")).toHaveLength(PACK_MOST);
    expect(who(many, `word${PACK_MOST - 1}`)).toEqual([`n${PACK_MOST - 1}`]);
    expect(who(many, "word0", true)).toEqual(["n0"]);
  });
  it("know a word by its start when it is very long", () => {
    const w = "a".repeat(50), p = makePack([text("a", w)]);
    expect([...wordsOf(w)][0]).toHaveLength(32);
    expect(who(p, w)).toEqual(["a"]);
    expect(who(p, w, true)).toEqual(["a"]);
  });
});
