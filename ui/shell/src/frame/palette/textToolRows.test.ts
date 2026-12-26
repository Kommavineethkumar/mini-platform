import { describe, expect, it } from "vitest";
import { sendSource } from "./sendContent";
import { findTools, fitting, keepOf, offeredTools, placeTextTools, textRowOf, textSaid, textToolRows, wayOf, withOffers, type TextContext, type TextSelection } from "./textToolRows";
import type { PaletteGroup } from "./bar";
import type { PaletteItem } from "../../state/rank";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const sel = (text: string, more: Partial<TextSelection> = {}): TextSelection => ({ text, from: "Notes", appId: "dev.mini.notes", editable: true, whole: true, ...more });
const ctx = (typed: string, more: Partial<TextContext> = {}): TextContext => ({ typed, selection: null, copied: null, now: 1_700_000_000_000, ...more });
const rows = (typed: string, more: Partial<TextContext> = {}) => textToolRows(ctx(typed, more)).rows;
const titles = (typed: string) => findTools(typed).map((f) => f.tool.title);
const data = (it: PaletteItem | undefined) => must(textRowOf(it));
const result = (it: PaletteItem | undefined): string => { const o = data(it).out(); return o.ok ? o.text : `(${o.why})`; };

describe("finding a tool by its everyday name", () => {
  it("knows it by name, with the words to work on after it, spaces and capitals as typed", () => {
    expect(findTools("uppercase")).toMatchObject([{ tool: { id: "upper" }, rest: "", named: true }]);
    expect(findTools("UPPERCASE Hello  World")).toMatchObject([{ tool: { id: "upper" }, rest: "Hello  World", named: true }]);
    expect(findTools("uppercase: hi")).toMatchObject([{ rest: "hi" }]);
    expect(titles("word count")).toEqual(["Word count"]);
    expect(titles("format json")).toEqual(["Format JSON"]);
    expect(titles("json")).toEqual(["Format JSON", "Shrink JSON"]);
    expect(titles("uuid")).toEqual(["New UUID"]);
    expect(titles("qr")).toEqual(["QR code"]);
    expect(titles("url encode a b")).toEqual(["Encode for a web address"]);
  });
  it("takes out empty lines, turns a list round and numbers it, asked for in plain words", () => {
    for (const t of ["remove empty lines", "delete blank lines"]) expect(titles(t), t).toEqual(["Remove empty lines"]);
    expect(titles("reverse the lines")).toEqual(["Reverse the lines"]);
    expect(titles("number the lines")).toEqual(["Make a numbered list"]);
    expect(result(rows("reverse lines", { selection: sel("one\n\ntwo") })[0])).toBe("two\none");
    expect(titles("reverse the decision")).toEqual([]);
  });
  it("finds it by the beginning of its name, behind what Mini found", () => {
    expect(findTools("upper")).toMatchObject([{ tool: { id: "upper" }, named: false }]);
    expect(titles("rand")).toEqual(["New UUID", "New random password", "Random number"]);
    expect(findTools("sort")).toMatchObject([{ tool: { id: "sort" }, named: false }]);
    expect(titles("text tools").length).toBeGreaterThan(20);
  });
  it("stays out of the way of words that ask for something else", () => {
    for (const t of ["", "u", "to", "the", "new", "make", "remove", "text", "lower the budget", "quote of the day", "list of guests", "json schema docs", "password manager", "timestamp bug", "uuid library", "count me in", "random thoughts", "colour of the kitchen", "trim the hedge", "sort out the garage", "budget", "lunch with Sam tomorrow 1pm"]) {
      expect(titles(t), t).toEqual([]);
    }
  });
});

describe("which text it works on", () => {
  it("takes the typed words, else the selected text, else the last copy, and says which", () => {
    const both = { selection: sel("picked"), copied: "copied" };
    expect(result(rows("uppercase typed", both)[0])).toBe("TYPED");
    expect(must(rows("uppercase typed", both)[0]).sub).toBe("TYPED");
    expect(result(rows("uppercase", both)[0])).toBe("PICKED");
    expect(must(rows("uppercase", both)[0]).sub).toBe("The selected text: picked");
    expect(result(rows("uppercase", { copied: "copied" })[0])).toBe("COPIED");
    expect(must(rows("uppercase", { copied: "copied" })[0]).sub).toBe("What you copied last: copied");
  });
  it("asks for the words when there is nothing to work on, and puts its name in the field", () => {
    const it = rows("uppercase")[0];
    expect(data(it).fill).toBe("uppercase ");
    expect(result(it)).toBe("(Type the words after “uppercase”, or select some text before you open the command bar.)");
    expect(wayOf(data(it), { caret: true, selected: false })).toBe("type");
  });
  it("never puts part of a long selection back over the whole", () => {
    const part = sel("x".repeat(4000), { whole: false });
    expect(result(rows("uppercase", { selection: part })[0])).toMatch(/^\(Apps give the command bar at most 4,000 characters/);
    // Copied in full by the person: that is used, and the result is only copied.
    const full = rows("uppercase", { selection: part, copied: "x".repeat(5000) })[0];
    expect(result(full)).toHaveLength(5000);
    expect(wayOf(data(full), { caret: true, selected: true })).toBe("copy");
    expect(offeredTools(ctx("", { selection: part }))).toEqual([]);
  });
  it("uses a selection or a copy for a colour or a timestamp only when it is one", () => {
    expect(result(rows("timestamp", { copied: "a secret note" })[0])).toBe("1700000000");
    expect(must(rows("timestamp", { copied: "a secret note" })[0]).sub).toBe("The time now, in seconds");
    expect(must(rows("timestamp", { copied: "1600000000" })[0]).title).toMatch(/^Timestamp as a date: .*2020/);
    expect(result(rows("timestamp 2023-11-14T22:13:20Z")[0])).toBe("1700000000");
    expect(must(rows("convert colour", { copied: "words" })[0]).title).toBe("Convert a colour");
    expect(rows("convert colour ff8800").map((r) => r.title)).toEqual(["Hex: #ff8800", "RGB: rgb(255, 136, 0)", "HSL: hsl(32, 100%, 50%)"]);
  });
});

describe("the rows", () => {
  it("offers the other ways to write a typed colour, each with its own row and the colour itself", () => {
    const r = textToolRows(ctx("#FF8800"));
    expect(r.lead).toBe(true);
    expect(r.rows.map((x) => x.title)).toEqual(["RGB: rgb(255, 136, 0)", "HSL: hsl(32, 100%, 50%)"]);
    expect(data(r.rows[0]).colour).toBe("rgb(255, 136, 0)");
    expect(new Set(r.rows.map((x) => x.id)).size).toBe(2);
  });
  it("offers to format typed JSON, broken or not, but not a note in brackets", () => {
    expect(rows('{"a":1}').map((x) => x.title)).toEqual(["Format JSON", "Shrink JSON"]);
    expect(must(rows('{"a":1,}')[0]).sub).toMatch(/^This JSON is broken/);
    expect(rows("[Draft] notes")).toEqual([]);
  });
  it("shows the count right in the row", () => {
    expect(must(rows("word count one two three")[0]).title).toBe("Word count: 3 words, 13 characters, less than a minute to read");
    expect(data(rows("word count one two")[0]).facts?.()).toContainEqual({ label: "Words", value: "2" });
  });
  it("offers both ways for base64 when the words are Base64", () => {
    expect(rows("base64 hello").map((r) => r.title)).toEqual(["Encode as Base64"]);
    expect(rows("base64 SGVsbG8gd29ybGQ=").map((r) => r.title)).toEqual(["Encode as Base64", "Decode Base64"]);
  });
  it("makes a password that no row, sentence or hand-off names", () => {
    const it = must(rows("random password")[0]);
    const made = result(it);
    expect(result(it)).toBe(made); // the one that is shown is the one that is used
    expect(JSON.stringify([it.title, it.sub, it.keywords, it.id])).not.toContain(made);
    expect(JSON.stringify([textSaid(data(it), "copy"), textSaid(data(it), "put")])).not.toContain(made);
    expect(sendSource(it, { typed: "random password", selection: null }, [])).toBeNull();
    expect(result(rows("password 40")[0]).length).toBeGreaterThanOrEqual(40);
  });
  it("sends a result on as the app the text was selected in", () => {
    const s = sel("picked");
    expect(sendSource(rows("uppercase", { selection: s })[0], { typed: "uppercase", selection: s }, [])).toEqual({ kind: "words", text: "PICKED", label: "Send the result to…", from: "Notes", appId: "dev.mini.notes" });
    expect(sendSource(rows("uppercase", { copied: "x" })[0], { typed: "uppercase", selection: null }, [])).toMatchObject({ text: "X", from: "your clipboard" });
    expect(sendSource(rows("uppercase")[0], { typed: "uppercase", selection: null }, [])).toBeNull();
  });
});

describe("what fits a selection", () => {
  it("offers the closest few, and none for a plain word", () => {
    expect(fitting('{"a": 1}')).toEqual(["json"]);
    expect(fitting('{\n"a": 1\n}')).toEqual(["json", "jsonmin"]);
    expect(fitting("https://mini.dev/a%20b")).toEqual(["qr", "urldec"]);
    expect(fitting("#ff8800")).toEqual(["colour"]);
    expect(fitting("1700000000")).toEqual(["stamp"]);
    expect(fitting("SGVsbG8gd29ybGQ=")).toEqual(["b64dec"]);
    expect(fitting("milk\nbread\nmilk")).toEqual(["unique", "sort"]);
    expect(fitting("PLEASE READ THIS FIRST")).toEqual(["sentence"]);
    expect(fitting("The **total** is [here](https://x.test)")).toEqual(["plain"]);
    expect(fitting("This paragraph came out of a document that\nwas broken to fit the width of a page and it\nis hard to read for anyone who opens it now")).toEqual(["join", "count"]);
    for (const t of ["", "budget", "Call Sam about the venue"]) expect(fitting(t), t).toEqual([]);
  });
  it("lists at most three, after the rows that hand the selection to an app", () => {
    const offers = offeredTools(ctx("", { selection: sel("# A  a\nMILK\nbread\nbread\n**x**  y") }));
    expect(offers.length).toBeLessThanOrEqual(3);
    expect(offeredTools(ctx("", { copied: '{"a":1}' }))).toEqual([]);
    const r = (id: string): PaletteItem => ({ id, kind: "verb", title: id });
    expect(withOffers([r("sel:ask"), r("sel:note"), r("sel:find")], [r("text:json")]).map((x) => x.id)).toEqual(["sel:ask", "sel:note", "text:json", "sel:find"]);
  });
});

describe("where the result goes", () => {
  const upper = (from: "selected" | "typed") => data(rows(from === "typed" ? "uppercase x" : "uppercase", { selection: sel("x") })[0]);
  it("replaces a selection that can be changed, goes in at the caret, or is copied", () => {
    expect(wayOf(upper("selected"), { caret: true, selected: true })).toBe("replace");
    expect(wayOf(upper("selected"), { caret: true, selected: false })).toBe("copy");
    expect(wayOf(upper("typed"), { caret: true, selected: false })).toBe("put");
    expect(wayOf(upper("typed"), { caret: false, selected: false })).toBe("copy");
  });
  it("never puts a count or a picture over the text it is about, and does nothing where there is no result", () => {
    expect(wayOf(data(rows("word count", { selection: sel("a b") })[0]), { caret: true, selected: true })).toBe("copy");
    expect(wayOf(data(rows("qr", { selection: sel("a b") })[0]), { caret: true, selected: true })).toBe("picture");
    expect(wayOf(data(rows("format json", { selection: sel("{oops") })[0]), { caret: true, selected: true })).toBe("none");
  });
  it("keeps the ends of the selection it replaces, and only the line breaks for tidy spaces", () => {
    expect(keepOf(upper("selected"), "replace")).toBe("ends");
    expect(keepOf(data(rows("tidy spaces", { selection: sel("a  b") })[0]), "replace")).toBe("breaks");
    expect(keepOf(upper("typed"), "replace")).toBeUndefined();
  });
});

describe("where the rows stand", () => {
  const g = (kind: PaletteItem["kind"], ...names: string[]): PaletteGroup => ({ kind, title: kind, items: names.map((title) => ({ id: `${kind}:${title}`, kind, title })) });
  const order = (gs: PaletteGroup[]) => gs.map((x) => (x.key === "text:tools" ? "TOOLS" : x.title));
  it("lead when named in full, after an answer and after a thing called just that", () => {
    const lead = textToolRows(ctx("qr"));
    expect(order(placeTextTools([g("calc", "4"), g("app", "Notes"), g("verb", "Save")], lead, "qr"))).toEqual(["calc", "TOOLS", "app", "verb"]);
    expect(order(placeTextTools([g("app", "QR"), g("verb", "qr")], lead, "qr"))).toEqual(["app", "TOOLS", "verb"]);
  });
  it("come after good matches when only the beginning of a name is typed, and before what only has its letters somewhere", () => {
    const loose = textToolRows(ctx("sort"));
    expect(order(placeTextTools([g("app", "Sorter"), g("action", "Set shortcut"), g("verb", "Sort this"), g("agent", "Ask")], loose, "sort"))).toEqual(["app", "TOOLS", "action", "verb", "agent"]);
    const keyed: PaletteGroup = { kind: "setting", title: "setting", items: [{ id: "s", kind: "setting", title: "Security", keywords: ["password"] }] };
    expect(order(placeTextTools([keyed], textToolRows(ctx("password")), "password"))).toEqual(["setting", "TOOLS"]);
  });
});

describe("looking at a long selection as the launcher opens", () => {
  it("does not hold the window up, whatever the text is", () => {
    const at = performance.now();
    for (const text of ["漢字".repeat(10_000), "a".repeat(100_000), "[".repeat(100_000), "![".repeat(50_000), "QUJD".repeat(25_000)]) fitting(text);
    expect(performance.now() - at).toBeLessThan(1_500);
  });
  it("still knows words in capitals and a Markdown link", () => {
    expect(fitting("PLEASE READ THIS")).toEqual(["sentence"]);
    expect(fitting("NASA")).toEqual([]);
    expect(fitting("see [the [plan](https://a.test)")).toContain("plain");
  });
});
