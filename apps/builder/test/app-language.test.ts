import { runInNewContext } from "node:vm";
import { homeOf } from "@mini/types/region";
import { monthFirst } from "@mini/sdk/days";
import { countries } from "@mini/types/currencies";
import { afterEach, describe, expect, it } from "vitest";
import { BLOCK_PARTS, BLOCKS, COMPOSED } from "../src/core/app/blocks";
import { appKitCss, appKitStyle } from "../src/core/app/kit";
import { isRightToLeft, languageBoot, languageCss, pageLanguage, wordsFor } from "../src/core/app/language";
import { placeText } from "../src/core/app/prompt";
import { readTables, RECORD_LIMITS, recordTools } from "../src/core/app/records";
import { actionWords, KIT_ERRORS, KIT_WORDS, translate, WORD_LANGUAGES, wordsOf } from "../src/core/app/words";
import { buildAppDoc } from "../src/core/preview";
import { columnReader } from "../src/core/sheet";

const page = (lang: string, body = "<h1>x</h1>") => `<!doctype html><html${lang ? ` lang="${lang}"` : ""}><head></head><body>${body}</body></html>`;
const here = globalThis as { miniHome?: unknown };
afterEach(() => { delete here.miniHome; });

/** Runs an app's boot in a page of its own (another realm, so nothing here is changed) and answers what `code` says there. */
function inPage<T>(html: string, home: object | null | undefined, code: string, search = ""): T {
  const root = { lang: "", dir: "" };
  const box: Record<string, unknown> = { document: { documentElement: root }, location: { search }, URLSearchParams, root };
  return JSON.parse(runInNewContext(`var window=globalThis;window.Intl=Intl;window.Date=Date;window.Number=Number;window.String=String;${languageBoot(html, home as never)}\nJSON.stringify(${code})`, box) as string) as T;
}
const DAY = "new Date(2026, 2, 5, 14, 30)";

describe("the language of a made app", () => {
  it("is what the page says, or what its letters say when it says none or English", () => {
    expect(pageLanguage(page("de"))).toBe("de");
    expect(pageLanguage(page("pt-br"))).toBe("pt-BR");
    expect(pageLanguage(page(""))).toBe("en");
    expect(pageLanguage(page("not a tag!"))).toBe("en");
    expect(pageLanguage(page("en", "<h1>வாடகை</h1><button>சேமி</button>"))).toBe("ta");
    expect(pageLanguage(page("", "<h1>買い物リスト</h1>"))).toBe("ja");
    expect(pageLanguage(page("en", "<h1>فہرست</h1><p>گاڑی ڈھونڈیں</p>"))).toBe("ur");
    expect(pageLanguage(page("en", "<h1>Витрати</h1><p>їжа</p>"))).toBe("uk");
    // An English app with a few words of another language is in English, and so is one whose script alone holds them.
    expect(pageLanguage(page("en", "<h1>Learn Japanese words</h1><p>猫</p>"))).toBe("en");
    expect(pageLanguage(page("en", "<h1>Words</h1><script>const a = 'தமிழ் சொற்கள் நிறைய';</script>"))).toBe("en");
  });

  it("reads from right to left where the language does", () => {
    for (const l of ["ar", "he", "fa", "ur-PK"]) expect(isRightToLeft(l)).toBe(true);
    for (const l of ["en", "de", "ta"]) expect(isRightToLeft(l)).toBe(false);
    expect(inPage(page("ar"), null, "root")).toEqual({ lang: "ar", dir: "rtl" });
    expect(inPage(page("de"), null, "root")).toEqual({ lang: "de", dir: "" });
  });
});

describe("dates, numbers and money", () => {
  const say = `[${DAY}.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }), ${DAY}.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), (1234567.5).toLocaleString(), new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" }).format(1234.5)].map((t) => t.replace(/\\s/g, " ").replace(/^(\\p{L}+), (?=\\p{N})/u, "$1 "))`;

  it("follow each person in an English app, as in Mini's own apps", () => {
    expect(inPage(page("en"), homeOf({ country: "US" }), say)).toEqual(["Thursday, March 5", "2:30 PM", "1,234,567.5", "€1,234.50"]);
    expect(inPage(page("en"), homeOf({ country: "DE" }), say)).toEqual(["Thursday 5 March", "14:30", "1.234.567,5", "1.234,50 €"]);
    expect(inPage(page("en"), homeOf({ country: "IN" }), say)).toEqual(["Thursday 5 March", "2:30 pm", "12,34,567.5", "€1,234.50"]);
  });

  it("are in the app's words, with the person's clock and marks", () => {
    expect(inPage(page("de"), homeOf({ country: "DE" }), say)).toEqual(["Donnerstag 5. März", "14:30", "1.234.567,5", "1.234,50 €"]);
    const [date, time, number] = inPage<string[]>(page("de"), homeOf({ country: "US" }), say);
    expect(date).toBe("Donnerstag 5. März");
    expect(time).toMatch(/^2:30/);
    expect(number).toBe("1,234,567.5");
    const [tamil, , lakhs] = inPage<string[]>(page("ta"), homeOf({ country: "IN" }), say);
    expect(tamil).toContain("மார்ச்");
    expect(lakhs).toBe("12,34,567.5");
    // One calendar and one set of figures for everybody: a form's own date field has no other.
    expect(inPage(page("fa"), homeOf({ country: "IR" }), `${DAY}.toLocaleDateString()`)).toMatch(/2026/);
  });

  it("reach an installed page through its address, and a broken one changes nothing", () => {
    const at = (h: unknown) => `?mb=${encodeURIComponent(JSON.stringify({ h }))}`;
    expect(inPage(page("en"), undefined, "(1234.5).toLocaleString()", at(homeOf({ country: "DE" })))).toBe("1.234,5");
    expect(inPage(page("en"), undefined, "[(1234.5).toLocaleString(), typeof miniHome]", at({ dates: "%%", numbers: "x y" }))).toEqual(["1,234.5", "undefined"]);
    expect(inPage(page("fr"), undefined, "(1234.5).toLocaleString().replace(/\\s/g, ' ')", "?mb=nonsense")).toBe("1 234,5");
  });

  it("leaves a locale that the app names, and an app that is told nothing", () => {
    expect(inPage(page("de"), homeOf({ country: "DE" }), `${DAY}.toLocaleDateString("en-CA")`)).toBe("2026-03-05");
    expect(inPage(page("en"), null, "[typeof miniHome, Intl.Collator.name]")).toEqual(["undefined", "Collator"]);
  });

  it("starts the week as the person does", () => {
    expect(inPage(page("de"), homeOf({ country: "US" }), "miniHome.first")).toBe(7);
    expect(inPage(page("de"), homeOf({ country: "DE" }), "miniHome.first")).toBe(1);
    expect(BLOCKS.month).toContain("window.miniHome.first % 7");
  });

  it("gives Builder the money of where the person is, and says nothing where Mini was not told", () => {
    expect(placeText()).toBe("");
    here.miniHome = homeOf({ country: "IN" });
    expect(placeText()).toContain("in India");
    expect(placeText()).toContain("use INR");
  });
});

describe("lists", () => {
  it("sort the way the app's language does", () => {
    const sort = (lang: string, words: string[]) => inPage(page(lang), null, `${JSON.stringify(words)}.sort((a, b) => a.localeCompare(b))`);
    expect(sort("sv", ["Örebro", "Zorn", "Ås", "Alm"])).toEqual(["Alm", "Zorn", "Ås", "Örebro"]);
    expect(sort("de", ["Zorn", "Örebro", "Otto"])).toEqual(["Örebro", "Otto", "Zorn"]);
    expect(sort("es", ["nube", "ñu", "oso"])).toEqual(["nube", "ñu", "oso"]);
    expect(inPage(page("sv"), null, `["Ö1", "Z10", "Z9"].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))`)).toEqual(["Z9", "Z10", "Ö1"]);
    expect(inPage(page("tr"), null, `["istanbul".toLocaleUpperCase(), "IĞDIR".toLocaleLowerCase(), "I".toLowerCase()]`)).toEqual(["İSTANBUL", "ığdır", "i"]);
    expect(inPage(page("de"), null, `new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(-1, "day")`)).toBe("gestern");
  });

  it("find a word without its accents, and keep the vowels of Tamil and Hindi", () => {
    const flat = /const flat = (\(v\) => .+?normalize\("NFC"\))/.exec(BLOCKS.finder ?? "")?.[1];
    const fold = runInNewContext(`(${flat})`) as (v: string) => string;
    expect(fold("Müller Çağrı ISPARTA")).toBe(fold("muller cagri ısparta"));
    expect(fold("أحمد")).toBe(fold("احمد"));
    expect(fold("கி")).not.toBe(fold("கு"));
    expect(fold("कि")).not.toBe(fold("का"));
    expect(fold("が")).not.toBe(fold("か"));
  });
});

describe("Mini's own words in a made app", () => {
  const source = Object.values({ ...BLOCK_PARTS, ...BLOCKS, ...COMPOSED }).join("\n");

  it("are the texts the blocks have", () => {
    const here = KIT_WORDS.filter((w) => source.includes(JSON.stringify(w)));
    // A text that somebody rewords shows in English until it is changed here too. More than a few of them want a look at words.ts.
    expect(KIT_WORDS.length - here.length).toBeLessThan(6);
  });

  it("are there in full for every language, with what goes before and after a name kept apart from it", () => {
    for (const code of WORD_LANGUAGES) {
      const { words, errors } = wordsOf(code) ?? { words: new Map<string, string>(), errors: [] };
      expect([code, words.size, errors.length]).toEqual([code, KIT_WORDS.length, KIT_ERRORS.length]);
      expect(words.get("Save")).toBeTruthy();
      expect(actionWords(code).map(([, list]) => list.length > 0 && list.every(Boolean))).toEqual([true, true, true, true, true, true, true]);
      const out = translate(source, code);
      expect(() => new Function(out)).not.toThrow();
      expect(out).not.toContain('"Closed without saving"');
    }
  });

  it("say what a table refuses, with the person's own words in it as they are", () => {
    const said = runInNewContext(`${translate("const x = err => err.message;", "de")}; miniSaid`) as (m: string) => string;
    expect(said("The Betrag must be a number.")).toMatch(/Betrag/);
    expect(said("The Betrag must be a number.")).not.toMatch(/must/);
    expect(said("The $1 $& must be a number.")).toContain("$1 $&");
    expect(said("Something else.")).toBe("Something else.");
  });

  it("say what an older record would have to have now", () => {
    for (const code of WORD_LANGUAGES) {
      const said = runInNewContext(`${translate("const x = err => err.message;", code)}; miniSaid`) as (m: string) => string;
      for (const [m, own] of [['"Weg" is not a stufe. Use Neu, Alt or Fertig.', ["Stufe", "Weg"]], ["The stufe must be yes or no.", ["Stufe"]], ['There is no stufe called "Weg".', ["Stufe", "Weg"]], ["The stufe must be an email address, like name@example.com.", ["Stufe"]]] as const) {
        for (const w of own) expect(said(m), code).toContain(w);
        expect(said(m), code).not.toMatch(/ is not | must | called |\$\d/);
      }
      const form = translate(BLOCKS.fields ?? "", code);
      expect(form).toContain("miniSaid(e.message)");
      for (const w of ['" It was “"', '"” before."', "Some of this does not fit"]) expect(form, code).not.toContain(w);
    }
  });

  it("say what does not fit a field, for every check a list can have", () => {
    const said = runInNewContext(`${translate("const x = err => err.message;", "de")}; miniSaid`) as (m: string) => string;
    const checks: Array<[string, string, string]> = [
      ["n", "1 to 5", "9"], ["n", "2 or more", "1"], ["n", "2 or less", "9"], ["n", "more than 2", "1"], ["n", "less than 2", "9"],
      ["n", "m or more", "1"], ["n", "m or less", "9"], ["n", "more than m", "1"], ["n", "less than m", "9"],
      ["d", "today or later", "2001-01-01"], ["d", "today or earlier", "2901-01-01"], ["d", "after today", "2001-01-01"], ["d", "before today", "2901-01-01"],
      ["d", "e or later", "2001-01-01"], ["d", "e or earlier", "2901-01-01"], ["d", "after e", "2001-01-01"], ["d", "before e", "2901-01-01"],
      ["w", "3 to 5 characters", "ab"], ["w", "3 or more characters", "ab"], ["w", "3 or less characters", "abcd"], ["w", "more than 3 characters", "ab"], ["w", "less than 3 characters", "abcd"],
    ];
    const heard = new Set<string>();
    for (const [name, check, value] of checks) {
      const spec = { sachen: { one: "Sache", title: "w", labels: { n: "Zahl", d: "Tag", w: "Wort" }, fields: { w: "text", n: "number", m: "number", d: "date", e: "date" }, checks: { [name]: check } } };
      const read = readTables(`<script type="application/json" data-mini-tables>${JSON.stringify(spec)}</script>`), t = read.tables[0];
      if (!t) throw new Error(check);
      expect([check, read.problems]).toEqual([check, []]);
      recordTools(RECORD_LIMITS).rules(t, { m: 5, e: "2026-05-05", [name]: name === "n" ? Number(value) : value }, null, (_n, why) => {
        heard.add(check);
        expect(said(why), `${check}: ${why}`).toMatch(/^(?:Zahl|Tag|Wort): /);
        expect(said(why), why).not.toMatch(/The | must | cannot | takes /);
      });
    }
    expect([...heard]).toEqual(checks.map(([, check]) => check));
  });

  it("stay English where Mini has none, and in an English app", () => {
    expect([wordsFor("de-AT"), wordsFor("zh"), wordsFor("zh-TW"), wordsFor("zh-Hant"), wordsFor("fi"), wordsFor("en")]).toEqual(["de", "zh", "", "", "", ""]);
    expect(translate(source, "")).toBe(source);
    const app = (lang: string) => buildAppDoc(page(lang, '<div id="a"></div><script>editor("t");</script>'), { theme: "light" });
    const has = (lang: string, w: string) => app(lang).includes(w);
    expect([has("de", '"Speichern"'), has("de", '"Save"'), has("en", '"Save"'), has("en", "miniSaid")]).toEqual([true, false, true, false]);
    // What the checks of a list say goes the same way: the call is looked for as it is written in the blocks.
    expect(app("de")).toContain("table.check(asked(), id)).map(");
  });
});

describe("room for longer words", () => {
  it("is made only for an app in another language", () => {
    expect(languageCss("en-GB")).toBe("");
    expect(appKitStyle(page("en"))).not.toContain("hyphens:auto");
    expect(appKitStyle(page("de"))).toContain("hyphens:auto");
    expect(languageCss("ta")).toContain("line-height:1.65");
    expect(languageCss("ar")).toContain("scaleX(-1)");
    // It changes only what the kit has, so a class of the app's own is never touched.
    for (const name of languageCss("ta").match(/\.[a-z][\w-]*/g) ?? []) expect(appKitCss()).toContain(name);
  });
});

describe("a sheet that says 3/4/2026", () => {
  const order = () => columnReader("de-DE").column("When", ["3/4/2026", "5/6/2026"]);
  it("is read as dates are written where the person is", () => {
    const first = () => JSON.stringify(order());
    const said = first();
    here.miniHome = homeOf({ country: "US" });
    expect(first()).not.toBe(said);
    here.miniHome = homeOf({ country: "IN" });
    expect(first()).toBe(said);
  });

  it("goes by the same countries as the rest of Mini", () => {
    const own = /"((?:[A-Z]{2} ){20,}[A-Z]{2})"/.exec(columnReader.toString())?.[1]?.split(" ");
    for (const country of countries()) {
      here.miniHome = { country };
      expect([country, own?.includes(country)]).toEqual([country, monthFirst()]);
    }
  });
});
