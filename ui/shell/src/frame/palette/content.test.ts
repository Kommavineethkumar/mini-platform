// Flow SRC-11: snippets' placeholders and the symbols list. `{date}`, `{time}`, `{datetime}` and `{clipboard}` fill from the
// device (the clipboard only from the history Mini already holds); any other `{name}` is a blank the palette asks for. The
// symbols are a static list of a few hundred with searchable names; the All scope shows only a few strong matches.
import { describe, expect, it } from "vitest";
import { MAX_FIELDS, expandSnippet, latestClipboard, snippetFields, snippetPlaceholders } from "./content";
import { SYMBOLS, codePoint, symbolMatches, symbolWords, type SymbolGroup } from "./symbols";
import { tokenScore } from "../../state/rank";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOW = new Date(2026, 11, 4, 9, 30, 0);

describe("snippet placeholders", () => {
  it("asks for every {name} that is not a device placeholder, once each, in first-use order", () => {
    expect(snippetFields("Hi {name}, thanks for {meeting}. See you, {Name}. {date} {time} {datetime} {clipboard}")).toEqual(["name", "meeting"]);
    expect(snippetFields("{Project lead} owns {project-id} and {due_date}")).toEqual(["Project lead", "project-id", "due_date"]);
    expect(snippetFields("plain text")).toEqual([]);
  });

  it("leaves braces that are not placeholders alone", () => {
    const text = 'JSON {"a": 1}, { spaced }, {}, {1abc}, {{name}}';
    expect(snippetFields(text)).toEqual(["name"]);
    expect(expandSnippet(text, NOW, "", { name: "Ada" })).toBe('JSON {"a": 1}, { spaced }, {}, {1abc}, {Ada}');
  });

  it("asks for {clipboard} too when the clipboard history holds nothing", () => {
    expect(snippetFields("Paste: {clipboard} for {name}", false)).toEqual(["clipboard", "name"]);
    expect(snippetFields("Paste: {clipboard}", true)).toEqual([]);
  });

  it("asks for at most a handful of blanks", () => {
    const text = Array.from({ length: 12 }, (_, i) => `{f${i}}`).join(" ");
    expect(snippetFields(text)).toHaveLength(MAX_FIELDS);
  });

  it("fills the device placeholders and the typed blanks, case aside", () => {
    const out = expandSnippet("Hi {Name}, {name}! {date} at {time}. {clipboard}", NOW, "pasted", { name: "Marco" });
    expect(out).toBe(`Hi Marco, Marco! ${NOW.toLocaleDateString()} at ${NOW.toLocaleTimeString()}. pasted`);
    expect(expandSnippet("{datetime}", NOW, "")).toBe(NOW.toLocaleString());
  });

  it("uses a typed value for {clipboard} when one was asked for, and keeps a blank with no value as written", () => {
    expect(expandSnippet("[{clipboard}]", NOW, "", { clipboard: "typed" })).toBe("[typed]");
    expect(expandSnippet("Hi {name}", NOW, "")).toBe("Hi {name}");
    expect(expandSnippet("Hi {name}", NOW, "", { name: "" })).toBe("Hi ");
  });

  it("never reaches into object properties for a blank called like one", () => {
    expect(snippetFields("{constructor} {toString}")).toEqual(["constructor", "toString"]);
    expect(expandSnippet("{constructor}", NOW, "")).toBe("{constructor}");
  });

  it("lists every placeholder for the row's line", () => {
    expect(snippetPlaceholders("Hi {name}, {date}; {Name}")).toEqual(["{name}", "{date}"]);
  });

  it("fills {clipboard} from the newest history entry, or nothing when there is none", () => {
    expect(latestClipboard([])).toBeNull();
    expect(latestClipboard([
      { id: "a", text: "old", copiedAt: 1, preview: "old", byteLen: 3 },
      { id: "b", text: "new", copiedAt: 5, preview: "new", byteLen: 3 },
      { id: "c", text: "mid", copiedAt: 3, preview: "mid", byteLen: 3 },
    ])).toBe("new");
  });
});

describe("the symbols list", () => {
  it("is a few hundred entries across every group, each with a name and a value, none twice", () => {
    expect(SYMBOLS.length).toBeGreaterThanOrEqual(300);
    const groups = new Set(SYMBOLS.map((s) => s.group));
    expect([...groups].sort()).toEqual((["Arrows", "Currency", "Emoji", "Greek", "Keyboard", "Maths", "Typography"] satisfies SymbolGroup[]).sort());
    for (const g of groups) expect(SYMBOLS.filter((s) => s.group === g).length).toBeGreaterThanOrEqual(25);
    expect(new Set(SYMBOLS.map((s) => s.name)).size).toBe(SYMBOLS.length);
    expect(new Set(SYMBOLS.map((s) => s.value)).size).toBe(SYMBOLS.length);
    for (const s of SYMBOLS) { expect(s.name.trim()).toBe(s.name); expect(s.value.length).toBeGreaterThan(0); }
  });

  it("keeps the twelve symbols that were there before, by the same names", () => {
    for (const name of ["Smile", "Grinning face", "Heart", "Thumbs up", "Party", "Check mark", "Right arrow", "Left arrow", "Command", "Option", "Shift", "Ellipsis"]) {
      expect(SYMBOLS.some((s) => s.name === name)).toBe(true);
    }
  });

  it("has the Greek alphabet, capital and small, with the right letters", () => {
    const greek = SYMBOLS.filter((s) => s.group === "Greek");
    expect(greek.find((s) => s.name === "Greek small alpha")?.value).toBe("α");
    expect(greek.find((s) => s.name === "Greek capital sigma")?.value).toBe("Σ");
    expect(greek.find((s) => s.name === "Greek small sigma")?.value).toBe("σ");
    expect(greek.find((s) => s.name === "Greek capital omega")?.value).toBe("Ω");
    expect(greek.find((s) => s.name === "Greek small omega")?.value).toBe("ω");
    expect(greek.filter((s) => s.name.startsWith("Greek capital"))).toHaveLength(24);
  });

  it("is found by name, alias, group and code point", () => {
    expect(codePoint("→")).toBe("U+2192");
    expect(codePoint("❤️")).toBe("U+2764");
    expect(symbolWords(must(SYMBOLS.find((s) => s.value === "→")))).toEqual(["Right arrow", "->", "arrow", "Arrows", "U+2192", "→"]);
    expect(symbolMatches("lambda").map((s) => s.value)).toEqual(expect.arrayContaining(["λ", "Λ"]));
    expect(symbolMatches("->")[0].value).toBe("→");
    expect(symbolMatches("rupee")[0].value).toBe("₹");
    expect(symbolMatches("ne")[0].value).toBe("≠");
    expect(symbolMatches("u+2192")[0].value).toBe("→");
    expect(symbolMatches("greek small pi")[0].value).toBe("π");
    expect(symbolMatches("ship")[0].value).toBe("🚢");
    expect(symbolMatches("→")[0].value).toBe("→");
  });

  it("shows only a few strong matches, and none for one letter or a loose fit", () => {
    expect(symbolMatches("arrow").length).toBe(5);
    expect(symbolMatches("arrow", 50).length).toBeGreaterThan(20);
    expect(symbolMatches("a")).toEqual([]);
    expect(symbolMatches("")).toEqual([]);
    expect(symbolMatches("zqxw")).toEqual([]);
    expect(symbolMatches("settings")).toEqual([]);
  });
});

describe("the short way through the symbols", () => {
  /** Every word of every symbol scored, which is what the search did before it left out words without the letters typed. */
  const slow = (query: string) => {
    const q = query.trim(), tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    return SYMBOLS.map((s, i) => {
      if (q === s.value) return { s, i, score: 1000 };
      const best = q.length < 2 ? [0] : tokens.map((t) => Math.max(...symbolWords(s).map((w) => tokenScore(t, w))));
      return { s, i, score: best.every((n) => n >= 45) ? best.reduce((a, b) => a + b, 0) : 0 };
    }).filter((x) => x.score).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 5).map((x) => x.s.value);
  };
  it("finds the same ones in the same order as scoring every word", () => {
    const words = [...new Set(SYMBOLS.flatMap((s) => [...symbolWords(s), s.name.split(" ").slice(0, 2).join(" "), s.name.replace(/ /g, ""), s.name.slice(0, 3)]))];
    const queries = [...words.filter((_, i) => i % 7 === 0), "->", "ne", "u+2192", "greek al", "É", "smile face", "zzz", "1", "€", "thumbsup", "createanote"];
    for (const q of queries) expect([q, symbolMatches(q).map((s) => s.value)]).toEqual([q, slow(q)]);
  });
});
