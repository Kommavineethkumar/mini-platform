// Read aloud: a note as sentences for a voice, each letter with its exact place in the note, whatever is written around it.
import { describe, expect, it } from "vitest";
import { ENGLISH, between, cutsOf, leftWords, placeOf, secondsLeft, sentencesOf, startAt, wordIn, type Sentence } from "../src/aloud/model";
import { align, stretchOf } from "../src/aloud/page";
import { groupVoices, howToAdd, languageOf, otherLanguage, pickVoice, sampleFor, voiceName, type VoiceLike } from "../src/aloud/voices";
import { prefsOf } from "../src/aloud/prefs";

const read = (text: string, names: typeof ENGLISH | null = null, lang = "en") => sentencesOf(text, { lang, names });
const says = (text: string, names: typeof ENGLISH | null = null, lang = "en") => read(text, names, lang).map((s) => s.say);
/** Every letter said is the letter that stands at its place, and a word leads back to itself. */
function exact(text: string, list: Sentence[]): void {
  for (const s of list) {
    expect(s.a.length).toBe(s.say.length);
    for (let i = 0; i < s.say.length; i++) {
      const a = s.a[i] ?? -1, b = s.b[i] ?? -1;
      if (a >= 0 && b - a === 1 && s.say[i] !== " ") expect(text[a]).toBe(s.say[i]);
    }
  }
}
const wordAt = (text: string, s: Sentence | undefined, word: string) => { if (!s) return null; const p = placeOf(s, { from: s.say.indexOf(word), to: s.say.indexOf(word) + word.length }); return p && text.slice(p.from, p.to); };

describe("a note as sentences", () => {
  it("reads the title, headings, paragraphs and lists, and leaves the marks out", () => {
    const text = "Trip plan\n\n## Why **now**\n\nThe *old* frame held. ~~Not~~ any more, says __Marta__!\n\n- Buy `glass`\n  1. Measure\n- [ ] Ask the town\n- [x] Pay #house/roof\n\n---\n\nEnd_of it";
    const list = read(text);
    expect(list.map((s) => s.say)).toEqual(["Trip plan", "Why now", "The old frame held.", "Not any more, says Marta!", "Buy glass", "1, Measure", "Ask the town", "Pay house/roof", "End_of it"]);
    expect(list.map((s) => s.kind)).toEqual(["title", "heading", "text", "text", "item", "item", "item", "item", "text"]);
    exact(text, list);
    for (const w of ["now", "Marta", "glass", "house"]) expect(list.some((s) => s.say.includes(w) && wordAt(text, s, w) === w)).toBe(true);
    // A heading rests longer than a sentence in a paragraph, and a line across the page longest.
    expect(list[1]?.rest).toBeGreaterThan(list[2]?.rest ?? 0);
    expect(list[7]?.rest).toBeGreaterThan(list[6]?.rest ?? 0);
  });

  it("says a link's words, of a bare address only the site, and never the rest of it", () => {
    const text = "Links\n\nSee [the **plan**](https://a.example/x?y=1) and https://www.town.example/a/b?c=d, or [[Glass prices|the prices]] and [[Putty]]. ![[Other note]] ![A red door](Pictures/a.png) ![IMG_1.png](Pictures/b.png)[^1]\n\n[^1]: From [Mail](mini://open?app=x)";
    const list = read(text, ENGLISH);
    expect(list.slice(1).map((s) => s.say).join(" ")).toBe("See the plan and town.example, or the prices and Putty. Other note Picture: A red door");
    exact(text, list);
    expect(wordAt(text, list[1], "town")).toBe("town");
    expect(wordAt(text, list[1], "prices")).toBe("prices");
    expect(placeOf(list[1] as Sentence, { from: list[1]?.say.indexOf("prices") ?? 0, to: (list[1]?.say.indexOf("prices") ?? 0) + 6 })?.from).toBe(text.indexOf("|the prices") + 5);
  });

  it("reads a table row by row without its lines, and names code, diagrams and formulas instead of spelling them", () => {
    const text = "Costs\n\n| Part | Cost |\n| :-- | --: |\n| Glass \\| panes | **24** |\n| | 6 |\n\n```js\nconst a = 1; // no\n```\n\n```mermaid\nflowchart LR\n```\n\n$$\nx^2\n$$\n\nSo $x^2$ is $5$.";
    expect(says(text, ENGLISH)).toEqual(["Costs", "Part, Cost", "Glass | panes, 24", "6", "Code, not read", "Diagram", "Formula", "So formula is 5."]);
    expect(says(text)).toEqual(["Costs", "Part, Cost", "Glass | panes, 24", "6", "So is 5."]);
    const list = read(text, ENGLISH), code = list[4] as Sentence;
    exact(text, list);
    expect(text.slice(code.from, code.to)).toBe("```js\nconst a = 1; // no\n```");
    expect(list[2]?.line).toBe(2);
  });

  it("reads quotes and boxes inside out, with the places of their own lines", () => {
    const text = "Q\n\n> It would be nice.\n> > Deeper **still**\n\n> [!warning] Mind the *frost*\n> - Water has to go\n\n> [!tip]\n> Pack light.";
    const list = read(text);
    expect(list.map((s) => s.say)).toEqual(["Q", "It would be nice.", "Deeper still", "Mind the frost", "Water has to go", "tip", "Pack light."]);
    exact(text, list);
    expect(list.map((s) => s.line)).toEqual([0, 2, 3, 5, 6, 8, 9]);
    expect(wordAt(text, list[2], "still")).toBe("still");
  });

  it("keeps places exact beside emoji, wide letters and Windows line ends, and does not say emoji", () => {
    const text = "Party 🎉 time\r\n\r\nBring 👩‍👩‍👧 family 🇮🇳 and ❤️ cake ©2027.\r\n\r\n🎈🎈\r\n\r\n- ✅ Tea";
    const list = read(text);
    expect(list.map((s) => s.say)).toEqual(["Party time", "Bring family and cake ©2027.", "Tea"]);
    exact(text, list);
    expect(wordAt(text, list[1], "cake")).toBe("cake");
  });

  it("cuts other languages where their sentences end", () => {
    for (const [lang, text, parts] of [
      ["ta", "வீடு\n\nகண்ணாடி மலிவு. மார்த்தா வருகிறார்!", ["வீடு", "கண்ணாடி மலிவு.", "மார்த்தா வருகிறார்!"]],
      ["ja", "計画\n\nガラスは安い。明日行きます。", ["計画", "ガラスは安い。", "明日行きます。"]],
      ["ar", "خطة\n\nهل الزجاج رخيص؟ نعم **جدا**.", ["خطة", "هل الزجاج رخيص؟", "نعم جدا."]],
      ["hi", "योजना\n\nकाँच सस्ता है। कल चलेंगे।", ["योजना", "काँच सस्ता है।", "कल चलेंगे।"]],
      ["de", "Plan\n\nDr. Weiß kommt um 8 Uhr. Schön, z. B. heute.", ["Plan", "Dr. Weiß kommt um 8 Uhr.", "Schön, z. B. heute."]],
    ] as const) { const list = read(text, null, lang); expect(list.map((s) => s.say)).toEqual(parts); exact(text, list); }
  });

  it("hands nothing over that an engine would break off, and loses no word of it", () => {
    const long = Array.from({ length: 90 }, (_, i) => `word${i}`).join(" "), ends = cutsOf(long, "en");
    expect(ends.length).toBeGreaterThan(2);
    ends.reduce((a, b) => { expect(b - a).toBeLessThanOrEqual(200); return b; }, 0);
    expect(says(`T\n\n${long}`).slice(1).join(" ")).toBe(long);
    const hard = "字".repeat(450);
    expect(says(`T\n\n${hard}`, null, "zh").slice(1).join("")).toBe(hard);
  });

  it("joins lines that run on and keeps short ones apart", () => {
    expect(says("T\n\nThis line was broken by hand somewhere about the seventieth letter\nand goes on here.")).toEqual(["T", "This line was broken by hand somewhere about the seventieth letter and goes on here."]);
    expect(says("T\n\nMarta Weiss\nHigh Street 4\nLeeds")).toEqual(["T", "Marta Weiss", "High Street 4", "Leeds"]);
  });

  it("finds where to start, only the chosen words, and the word an engine is at", () => {
    const text = "Plan\n\nOne is **here**. Two is there.", list = read(text);
    expect(startAt(list, 0)).toBe(0);
    expect(startAt(list, text.indexOf("is **"))).toBe(1);
    expect(startAt(list, text.indexOf("Two") + 1)).toBe(2);
    expect(startAt(list, text.length)).toBe(0);
    // A word that is cut in half is said whole.
    const some = between(list, text.indexOf("ere**"), text.indexOf("Two") + 2);
    expect(some.map((s) => s.say)).toEqual(["here.", "Two"]);
    exact(text, some);
    expect(wordIn("One is here.", 7)).toEqual({ from: 7, to: 11 });
    expect(wordIn("One is here.", 3)).toEqual({ from: 4, to: 6 });
    expect(wordIn("ガラスは安い。", 0, 3)).toEqual({ from: 0, to: 3 });
    expect(wordIn("x", 1)).toBeNull();
  });

  it("has nothing to say for a note of marks alone", () => { expect(says("---\n\n🎈\n\n![](a.png)\n\n| | |\n|--|--|\n")).toEqual([]); expect(says("")).toEqual([]); });

  it("tells roughly how long it takes", () => {
    const list = read(`T\n\n${"This is a sentence of about fifty letters, all told. ".repeat(60)}`);
    expect(secondsLeft(list, 0, 0, 2)).toBeLessThan(secondsLeft(list, 0, 0, 1));
    expect(leftWords(secondsLeft(list, 0, 0, 1))).toBe("About 4 min left");
    expect([leftWords(12), leftWords(61), leftWords(3600 * 2 + 600)]).toEqual(["Under a minute left", "About 1 min left", "About 2 h 10 min left"]);
  });
});

describe("the words on the drawn page", () => {
  it("are found in order, past an address and the number of a list item", () => {
    const list = read("T\n\n2. See https://www.town.example/two?see=2 for 2 rooms.")[1] as Sentence, drawn = "See https://www.town.example/two?see=2 for 2 rooms.", found = align(drawn, [list])[0];
    const at = (w: string) => { const i = list.say.lastIndexOf(w), s = found && stretchOf(drawn, found, { from: i, to: i + w.length }); return s && [s.from, drawn.slice(s.from, s.to)]; };
    expect(at("town")).toEqual([16, "town"]);
    expect(at("2")).toEqual([drawn.indexOf("2 rooms"), "2"]);
    const whole = found && stretchOf(drawn, found);
    expect(whole && drawn.slice(whole.from, whole.to)).toBe(drawn);
  });
});

const voice = (name: string, lang: string, o: Partial<VoiceLike> = {}): VoiceLike => ({ name, lang, voiceURI: name, localService: true, default: false, ...o });
describe("voices", () => {
  const all = [voice("Google Deutsch", "de-DE", { localService: false }), voice("Anna", "de-DE"), voice("Bad News", "en-US"), voice("Samantha", "en-US", { default: true }), voice("Daniel", "en_GB"), voice("Google UK English", "en-GB", { localService: false }), voice("Kyoko", "ja-JP")];
  it("takes the note's language first, and never an online voice by itself", () => {
    expect(pickVoice(all, "de", "en-GB")?.name).toBe("Anna");
    expect(pickVoice(all, "en", "en-GB")?.name).toBe("Daniel");
    expect(pickVoice(all, "ta", "en-GB")).toBeNull();
    expect(pickVoice(all.filter((v) => !v.localService), "en", "en-GB")).toBeNull();
  });
  it("lists the note's language, then the person's, then the rest, and says which are online", () => {
    const groups = groupVoices(all, "de", "en-GB");
    expect(groups.map((g) => [g.name, g.first])).toEqual([["German", true], ["English", true], ["Japanese", false]]);
    expect(groups[0]?.rows.map((r) => [r.name, r.sub])).toEqual([["Anna", "Germany"], ["Deutsch", "Germany, online"]]);
    expect(groups[1]?.rows.map((r) => r.name)).toEqual(["Daniel", "Samantha", "Bad News", "UK English"]);
    expect(voiceName({ name: "Microsoft Zira - English (United States)" })).toBe("Zira");
  });
  it("knows a language by its letters and small words, and a line in other letters", () => {
    expect(languageOf("Der Rahmen ist alt und das Glas ist nicht teuer.", "en-GB")).toBe("de");
    expect(languageOf("The frame is old and that is it.", "en-GB")).toBe("en-GB");
    expect(languageOf("வீடு கட்டுவோம்", "en")).toBe("ta");
    expect(languageOf("Milk, eggs", "de-DE")).toBe("de-DE");
    expect(otherLanguage("வீடு கட்டுவோம்", "en")).toBe("ta");
    expect(otherLanguage("Plain words", "en")).toBeNull();
  });
  it("has a sample and a way to add a voice for each system, and takes only sound choices from storage", () => {
    expect(sampleFor("sw")).toContain("1, 2, 3");
    expect(new Set(["mac", "windows", "linux", "other"].map(howToAdd)).size).toBe(4);
    expect(prefsOf({ rate: 9, voices: { en: "x", nope4: "y", de: 3 } })).toEqual({ rate: 1, voices: { en: "x" } });
    expect(prefsOf(null)).toEqual({ rate: 1, voices: {} });
  });
});
