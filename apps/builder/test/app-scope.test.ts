// Which of Mini's helpers a script gets (core/app/scope.ts, kit.ts). The names are ones apps also use for themselves, so what
// counts is whether a call can reach the script's own declaration, and nothing is ever declared twice.
import { describe, expect, it } from "vitest";
import { blocksFor, helpersFor } from "../src/core/app/kit";
import { codeOnly, namesIn } from "../src/core/app/scope";

const calls = (script: string, name = "month") => namesIn(script).calls(name);

describe("codeOnly", () => {
  it("blanks strings, comments, template text and regular expressions, and keeps length, lines and code", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a script's own template text, read as text
    const script = 'const a = "month(1)"; // month(2)\n/* month(\n3) */ const b = `month(${month(4)} month(`; const c = /[/"]month\\(/g; const d = 8 / 2 / month(5);';
    const code = codeOnly(script);
    expect(code).toHaveLength(script.length);
    expect(code.split("\n")).toHaveLength(3);
    expect(code.match(/month\(/g)).toHaveLength(2);
    expect(code).toContain("month(4)");
    expect(code).toContain("month(5)");
  });
});

describe("namesIn", () => {
  it("sees a call, also after a spread, and not a word in text or a comment", () => {
    expect(calls("month(el, {});")).toBe(true);
    expect(calls("const all = [...month(x)];")).toBe(true);
    expect(calls('p.textContent = "per month (30 days)"; // month(el)')).toBe(false);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a script's own template text, read as text
    expect(calls("label = `each month (${n})`;")).toBe(false);
  });

  it("an object key, a method call and a method of the app's are not calls of the helper", () => {
    expect(calls("const o = { month: 1 }; o.month(2); view?.month(3);")).toBe(false);
    expect(calls("const o = { month(d) { return d; }, get month() { return 1; } };")).toBe(false);
    expect(calls("const { month: m } = o; m(1);")).toBe(false);
  });

  it("the script's own top-level name wins, however it is declared", () => {
    for (const own of [
      "const month = (d) => d;",
      "let a = 1, month = 2;",
      "function month(d) { return d; }",
      "async function month() {}",
      "const { month } = store;",
      "const [day, month] = parts;",
      'import { month } from "./x.js";',
      "class month {}",
      "if (a) { var month = 1; }",
    ]) expect(calls(`${own} month(el, {});`), own).toBe(false);
  });

  it("a name used inside one function does not hide the helper from another", () => {
    for (const own of [
      "function total() { const month = new Date().getMonth(); return month; }",
      "const total = (rows, month) => rows.filter((r) => r.m === month).length;",
      "const total = month => month + 1;",
      "for (const month of months) { list.append(month); }",
      "for (let i = 0, month = 1; i < 3; i++) use(month);",
      "try { a(); } catch (month) { b(month); }",
      "months.forEach(function (month) { use(month); });",
    ]) expect(calls(`${own}\nfunction draw() { month(el, {}); }`), own).toBe(true);
  });

  it("a call that would reach the script's own name is left alone", () => {
    expect(calls("function draw() { const month = pick(); month(1); }")).toBe(false);
    expect(calls("const run = (month) => month(1);")).toBe(false);
    expect(calls("function run(month) { return month(1); }")).toBe(false);
  });

  it("a script that cannot be read with certainty counts any declaration", () => {
    expect(calls("function draw() { const month = 1; } } month(el, {});")).toBe(false);
    expect(calls("} month(el, {});")).toBe(true);
  });
});

describe("what is added", () => {
  it("the small helpers and the blocks are told apart, and each brings the pieces it needs", () => {
    const script = 'picker(el, {}); save("a", 1);';
    expect(helpersFor(script)).toMatch(/^function save\(/);
    const blocks = blocksFor(script);
    expect([...blocks.matchAll(/^(?:async )?function (\w+)/gm)].map((m) => m[1])).toEqual(["miniEl", "miniCss", "miniKeep", "picker"]);
  });

  it("an element kept in a variable called board is no clash unless the script calls it", () => {
    expect(blocksFor('const board = document.getElementById("board"); board.append(x);')).toBe("");
    expect(blocksFor('const board = document.getElementById("board"); board(board, {});')).toBe("");
    expect(blocksFor('const boardEl = document.getElementById("board"); board(boardEl, {});')).toContain("function board(");
  });

  it("every block parses beside a script that uses all of them, as a script and as a function body", () => {
    const script = "fields(a, 'x'); board(a, {}); month(a, {}); chart(a, {}); picker(a, {}); undoToast('x');";
    const added = blocksFor(script);
    expect(() => new Function(`${script}\n${added}`)).not.toThrow();
    expect(blocksFor(`${script}\n${added}`)).toBe("");
    // What a page's checks must never find in Mini's own text.
    expect(added).not.toMatch(/innerHTML|insertAdjacent|<style|<script|<\/|eval\(/);
  });
});
