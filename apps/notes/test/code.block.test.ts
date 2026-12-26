// Code kept in a note (src/code/): how a hand-off from the Editor is written, read back from the note's text, and changed for the
// file's version; what a note with code exports; and that nothing in kept code counts as a tag, a link or a to-do.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sourceView } from "@mini/sdk";
import { addedText } from "../src/capture/add";
import { appendBlock, captureModes, createInput, parseCapture, previewOf, sourceLine, type Capture } from "../src/capture/capture";
import { blockKey, codeBlocks, codeMarkdown, takeEdit } from "../src/code/block";
import { Looks, readLooks } from "../src/code/looks";
import { codeRows } from "../src/code/rows";
import { extractTags, extractWikiLinks, scanLines, tagsOf } from "../src/core";
import { INLINE_RE } from "../src/inline";
import { markdownHtml, noteMarkdown } from "../src/portable";
import { takeTagOff } from "../src/picknotes/tags";
import { detailOf, listEdit, listMarkdown, listSources } from "../src/sources/list";
import { atQuote, citesOf, openOf, readSource, sourceAtLine } from "../src/sources/parse";
import { applyTo } from "./sources-edit";

const CODE = "export function priceOf(stall: Stall): number {\n  return stall.metres * RATE;\n}";
const BLOCK = `> \`\`\`ts
> export function priceOf(stall: Stall): number {
>   return stall.metres * RATE;
> }
> \`\`\`
>
> — Source: priceOf · src/prices.ts, lines 12–14 · via Editor`;
const source = { kind: "file" as const, path: "src/prices.ts", line: 12, to: 14, title: "priceOf" };
const sent = (more: Record<string, unknown> = {}) => ({ capture: { title: "priceOf in prices.ts", selection: CODE, source, lang: "ts", app: "Editor", ...more } });
const capture = (raw: unknown): Capture => { const c = parseCapture(raw); if (!c) throw new Error("not a capture"); return c; };
const only = (text: string) => { const [b, ...more] = codeBlocks(text); if (!b || more.length) throw new Error("not one piece of code"); return b; };

describe("from the Editor", () => {
  it("is kept as a block of code with its source, in a new note and in one that is there", () => {
    const c = capture(sent());
    expect(captureModes(c)).toEqual(["clip"]);
    expect(sourceLine(c)).toBe("From Editor · src/prices.ts, lines 12–14");
    expect(createInput(c, "clip", "Look at this", "ws_1")).toEqual({ text: `priceOf in prices.ts\n\nLook at this\n\n${BLOCK}`, kind: "note", expectedWorkspace: "ws_1" });
    expect(appendBlock(c, "clip", "")).toBe(BLOCK);
    expect(addedText(`Plan\n\n${BLOCK}`, c, "clip", "")).toBe(`Plan\n\n${BLOCK}\n\n${BLOCK}`);
  });
  it("comes in whole lines that fit their numbers, with the indent they had", () => {
    const c = capture(sent({ selection: "\n    return a;  \r\n    return b;\n\n", source: { ...source, to: 90 } }));
    expect(c).toMatchObject({ selection: "    return a;\n    return b;", code: { source: { line: 13, to: 14 } } });
    expect(previewOf(c, "clip").text).toBe("    return a;\n    return b;");
    const long = capture(sent({ selection: Array.from({ length: 5_000 }, (_, i) => `line ${i}`).join("\n") }));
    expect(long.selection.length).toBeLessThanOrEqual(20_000);
    expect(long.selection.split("\n")).toHaveLength((long.code?.source.to ?? 0) - 11);
    expect(long.selection.split("\n").every((l, i) => l === `line ${i}`)).toBe(true);
  });
  it("is an ordinary clip when it names no lines of a file, and a page stays a page", () => {
    for (const bad of [{ ...source, path: "../up.ts" }, { ...source, line: 0 }, { kind: "document", path: "a.pdf" }, "src/a.ts"]) expect(capture(sent({ source: bad })).code).toBeUndefined();
    expect(capture(sent({ url: "https://a.example/" })).code).toBeUndefined();
    expect(capture(sent({ quoted: true })).quoted).toBeUndefined();
  });
  it("has a longer fence when the code holds one, and no language that is not one", () => {
    const code = "Use:\n```ts\na();\n```\n\n````\nb\n````", text = codeMarkdown({ code, lang: "ts x`y", source });
    expect(text.split("\n")[0]).toBe("> `````");
    expect(only(text)).toMatchObject({ code, source });
  });
});

describe("in the note's text", () => {
  it("is read back as it was written, wherever it stands", () => {
    expect(only(BLOCK)).toEqual({ from: 0, to: 6, code: CODE, lang: "ts", source, via: "Editor" });
    expect(only(`Prices\n\nwords\n${BLOCK}\n\nafter`)).toMatchObject({ from: 3, to: 9, code: CODE });
    expect(only(BLOCK.replace(/\n/g, "\r\n"))).toMatchObject({ code: CODE, source });
  });
  it("written by hand it works the same: one line, a hyphen, no name, no app, no language", () => {
    const by = (what: string) => `> ~~~\n> a();\n> ~~~\n> — Source: ${what}`;
    expect(only(by("src/a.ts, line 3")).source).toEqual({ kind: "file", path: "src/a.ts", line: 3 });
    expect(only(by("run · a.ts, lines 3-5")).source).toEqual({ kind: "file", path: "a.ts", line: 3, to: 5, title: "run" });
    expect(only(by("Makefile, line 3 · via Editor")).source).toMatchObject({ path: "Makefile", line: 3 });
  });
  it("is strict about what names lines of a file", () => {
    for (const what of ["src/a.ts, lines 3", "src/a.ts, line 3–5", "src/a.ts, lines 5–3", "src/a.ts, line 0", "src/a.ts, lines 1–9000", "src/a.ts, p. 3", "../a.ts, line 3", "The Waste Land, lines 12–18", "Dr. No, line 3", "src/a.ts, line 3 · via Agent"])
      expect([what, readSource(what)]).toEqual([what, null]);
  });
  it("beside anything else in its quote is a quote with a source, not a piece of code", () => {
    for (const text of [BLOCK.replace("> ```ts", "> see:\n> ```ts"), `${BLOCK}\n> more`, BLOCK.replace(">\n", "> and this\n"), "> words\n> — Source: src/a.ts, line 3", BLOCK.replace("> ```\n>\n", ">\n")]) expect([text, codeBlocks(text)]).toEqual([text, []]);
  });
  it("opens the Editor at its lines from the write view, without looking for its words", () => {
    const cites = citesOf(BLOCK), at = sourceAtLine(cites, 2);
    expect(at?.open).toEqual(source);
    expect(cites[0] && [openOf(cites[0]), cites[0].quotes[0] && atQuote(cites[0], cites[0].quotes[0]), cites[0].quotes[0]?.text]).toEqual([source, source, CODE.replace(/\s+/g, " ")]);
    expect(sourceView(source)).toEqual({ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "src/prices.ts", line: 12, to: 14 } });
  });
  it("is listed once for its file, by the file's name, and the list is known again", () => {
    const text = `N\n\n${BLOCK}\n\n${BLOCK.replace("priceOf ·", "RATE ·").replace("lines 12–14", "line 3")}`, [s] = listSources(citesOf(text));
    expect(s && [s.title, detailOf(s)]).toEqual(["prices.ts", "Line 3 and lines 12–14 · 2 quotes"]);
    expect(listMarkdown(listSources(citesOf(text)))).toBe("1. prices.ts, line 3 and lines 12–14");
    const listed = applyTo(text, listEdit(text, listSources(citesOf(text))));
    expect(listEdit(listed, listSources(citesOf(listed)))).toBeNull();
    const again = listed.replace("lines 12–14 · via", "lines 20–22 · via");
    expect(applyTo(again, listEdit(again, listSources(citesOf(again))))).toBe(again.replace("and lines 12–14", "and lines 20–22"));
  });
});

describe("the file's version", () => {
  const now = { line: 20, to: 22, text: CODE.replace("RATE", "RATE * 1.2") };
  it("takes the place of the code and the line numbers, and of nothing else", () => {
    const text = `Prices\n\n${BLOCK}\n\nmine`, edit = takeEdit(text, only(text), now);
    expect(applyTo(text, edit)).toBe(text.replace("* RATE;", "* RATE * 1.2;").replace("lines 12–14", "lines 20–22"));
    expect(text.slice(0, edit.from)).toBe("Prices\n\n");
    expect(only(applyTo(text, edit))).toMatchObject({ code: now.text, source: { line: 20, to: 22 }, lang: "ts" });
  });
  it("goes from several lines to one, keeps Windows line ends, a hand-written source line and a longer fence where it needs one", () => {
    expect(applyTo(BLOCK, takeEdit(BLOCK, only(BLOCK), { line: 7, to: 7, text: "x();" }))).toBe("> ```ts\n> x();\n> ```\n>\n> — Source: priceOf · src/prices.ts, line 7 · via Editor");
    const crlf = BLOCK.replace(/\n/g, "\r\n");
    expect(applyTo(crlf, takeEdit(crlf, only(crlf), now)).replace(/\r\n/g, "")).not.toContain("\n");
    const hand = "> ~~~\n> a();\n> ~~~\n> – Source: a, line 9 · src/a.ts, line 3";
    expect(applyTo(hand, takeEdit(hand, only(hand), { line: 4, to: 5, text: "```\nb" }))).toBe("> ````\n> ```\n> b\n> ````\n>\n> – Source: a, line 9 · src/a.ts, lines 4–5");
  });
  it("is laid beside the note's line by line", () => {
    expect(codeRows("a\nb\nc", "a\nB\nc\nd")).toEqual([{ kind: "same", text: "a" }, { kind: "old", text: "b" }, { kind: "new", text: "B" }, { kind: "same", text: "c" }, { kind: "new", text: "d" }]);
    expect(codeRows("a", "a")).toEqual([{ kind: "same", text: "a" }]);
  });
});

describe("the Editor's answer", () => {
  it("is read strictly, and one that is not for these pieces says nothing", () => {
    const items = [{ state: "same" }, { state: "moved", line: 3, to: 4 }, { state: "changed", line: 3, to: 4, text: "a\nb" }, { state: "changed", line: 1, to: 500, text: "a\nb" }, { state: "gone" }, { state: "nofile" }];
    expect(readLooks({ items }, 6)).toEqual([items[0], items[1], items[2], { ...items[3], cut: true }, items[4], items[5]]);
    expect(readLooks({ items: [{ state: "unread" }, { state: "moved" }, { state: "moved", line: 4, to: 3 }, { state: "changed", line: 1, to: 1 }, null] }, 5)).toEqual([null, null, null, null, null]);
    for (const bad of [null, "x", {}, { items: "x" }, { items }]) expect(readLooks(bad, 1)).toEqual([null]);
  });
  it("says where lines are now, and forgets what is no longer said", () => {
    const looks = new Looks(), block = only(BLOCK);
    looks.say([{ block, look: { state: "moved", line: 40, to: 42 } }]);
    expect(looks.now(source)).toEqual({ ...source, line: 40, to: 42 });
    expect(looks.now({ ...source, line: 13 })).toMatchObject({ line: 13 });
    looks.say([{ block, look: null }]);
    expect([looks.of(blockKey(block)), looks.now(source)]).toEqual([null, source]);
  });
});

describe("a note with code in it", () => {
  const css = codeMarkdown({ code: ".a { color: #fff; }\n#top { x: [[y]] }\n- [ ] no", lang: "css", source: { kind: "file", path: "a.css", line: 1, to: 3 }, via: "Editor" });
  it("has no tag, link or to-do from the code, and a tag after the quote still counts", () => {
    const text = `N #real\n\n${css}\n\n#after\n[[Other]]`;
    expect(extractTags(text)).toEqual(["real", "after"]);
    expect(extractWikiLinks(text)).toEqual(["Other"]);
    expect(extractTags("> ```\n> #no\n#yes")).toEqual(["yes"]);
    expect(scanLines(css).map((l) => l.code)).toEqual([true, true, true, true, true, false, false]);
    expect(takeTagOff(`N\n\n${css.replace("#fff", "#real")}\n\n#real`, "real")).toEqual({ text: `N\n\n${css.replace("#fff", "#real")}` });
  });
  it("leaves as good Markdown and good HTML", () => {
    expect(noteMarkdown({ text: `N\n\n${BLOCK}`, createdAt: 0, updatedAt: 0 })).toContain(`\n\n${BLOCK}\n`);
    expect(markdownHtml(BLOCK)).toBe(`<blockquote><pre><code class="language-ts">${CODE}</code></pre>\n<p>— Source: priceOf · src/prices.ts, lines 12–14 · via Editor</p></blockquote>`);
  });
});

it("in a narrow pane the head wraps, and neither the path nor the state is cut", () => {
  const css = readFileSync(new URL("../src/code/code.css", import.meta.url), "utf8"), rule = (name: string) => css.match(new RegExp(`\\.${name} \\{([^}]*)\\}`))?.[1] ?? "";
  for (const name of ["code-head", "code-what", "code-side", "code-acts"]) expect(rule(name)).toContain("flex-wrap: wrap");
  for (const name of ["code-name", "code-where"]) expect(rule(name)).toContain("overflow-wrap: anywhere");
  expect(css).not.toMatch(/ellipsis|white-space: nowrap|#[0-9a-f]{3}/i);
});

describe("tags in any script", () => {
  it("reads a tag in Hindi, Tamil or Arabic whole, with its vowel signs", () => {
    expect(extractTags("buy milk #घर #அம்மா #العائلة/سفر. #café, a#b")).toEqual(["घर", "அம்மா", "العائلة/سفر", "café"]);
    expect(tagsOf("buy milk #घर #அம்மா #हिन्दी")).toEqual(["घर", "அம்மா", "हिन्दी"]);
    expect([..."pay #வீடு now".matchAll(INLINE_RE)].map((m) => m[12])).toEqual(["வீடு"]);
  });
});
