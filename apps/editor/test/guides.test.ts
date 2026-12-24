// See how code is nested (Labs, `labsGuides`): how far in each line is, the block around the caret, the names around a line in
// many languages, and which white space is stray.
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import type { Indent } from "../src/indent/detect";
import { Upwards } from "../src/guides/guidesField";
import { around, blockAt, fewer, hasNames, levels, nameOf, strays } from "../src/guides/model";

const two: Indent = { tabs: false, size: 2 }, four: Indent = { tabs: false, size: 4 }, TABS: Indent = { tabs: true, size: 4 };
const read = (text: string) => { const l = text.split("\n"); return { at: (n: number) => l[n - 1] ?? "", last: l.length }; };
const JS = "class A {\n  one() {\n    if (x) {\n      y();\n\n      z();\n    }\n  }\n\n  two() {\n  }\n}\n";

it("a line's steps, and an empty line's from what is around it", () => {
  const { at, last } = read(JS);
  expect(levels(at, 1, last, last, two)).toEqual([0, 1, 2, 3, 3, 3, 2, 1, 1, 1, 1, 0, 0]);
  expect(levels(at, 5, 5, last, two)).toEqual([3]);
  const py = read("def f():\n\n    a\n\nb");
  expect(levels(py.at, 1, 5, 5, four)).toEqual([0, 1, 1, 0, 0]);
  expect(levels(read("a\n      b").at, 1, 2, 2, four)).toEqual([0, 2]); // a started step counts
});

it("the block the caret is in, opens or closes", () => {
  const { at, last } = read(JS), all = { from: 1, to: last }, block = (n: number, reach = all) => blockAt(at, n, last, two, reach);
  expect(block(4)).toEqual({ step: 2, from: 4, to: 6 });
  expect(block(3)).toEqual({ step: 2, from: 4, to: 6 });
  expect(block(7)).toEqual({ step: 2, from: 4, to: 6 });
  expect(block(9)).toEqual({ step: 0, from: 2, to: 11 });
  expect(block(last)).toBeNull();
  expect(block(4, { from: 5, to: 5 })).toEqual({ step: 2, from: 4, to: 4 }); // no further than what is in sight
});

it("names what a line starts, in the ways languages write it", () => {
  const named: [string, string | null][] = [
    ["export default async function load(a) {", "load"], ["function* walk() {", "walk"], ["export class Basket<T> extends Box {", "Basket"], ["const App = () => {", "App"], ["export const useX = async (a: number): Promise<void> => {", "useX"], ["const Row = memo(function Row() {", null],
    ["total(items) {", "total"], ["private async #read<T>(x: T): Promise<T> {", "#read"], ["get size() {", "size"], ["constructor() {", "constructor"], ["if (a) {", null], ["} else if (a) {", null], ["for (const a of b) {", null], ["items.forEach((x) => {", null], ["return new Map([", null], ["const a = {", null], ["switch (x) {", null],
    ["def find(self, name):", "find"], ["async def go():", "go"], ["class Rota(Base):", "Rota"], ["with open(p) as f:", null], ["try:", null],
    ["func main() {", "main"], ["func (s *Stall) Name() string {", "Stall.Name"], ["type Stall struct {", "Stall"],
    ["pub(crate) fn parse<'a>(s: &'a str) -> Result<()> {", "parse"], ["impl<T> Display for Foo<T> {", "impl <T> Display for Foo<T>"], ["pub struct A {", "A"], ["match x {", null],
    ["public static void main(String[] args) throws Exception {", "main"], ["public record Point(int x) {", "Point"], ["@Override", null],
    ["int main(void) {", "main"], ["static struct a *b(int c) {", "b"], ["std::string A::name() const {", "name"], ["template <typename T>", null], ["namespace market {", "market"],
    ["fun add(a: Int): Int {", "add"], ["override fun onCreate() {", "onCreate"], ["defmodule Shop.Rota do", "Shop.Rota"], ["defp helper(x) do", "helper"], ["def valid?", "valid?"], ["module Market", "Market"],
    ['resource "aws_s3_bucket" "pages" {', "aws_s3_bucket.pages"], ["message Stall {", "Stall"], ["build() {", "build"], ["function build {", "build"], ["local function f()", "f"], ["trait Shape {", "Shape"], ["public function show($id) {", "show"],
  ];
  for (const [line, name] of named) expect(nameOf(line), line).toBe(name);
  expect(nameOf("static int add(", ") {")).toBe("add");
  expect(nameOf("print(", ")")).toBeNull();
});

it("the names around a line, past closers, several lines of arguments, labels and comments", () => {
  const names = (text: string, n: number, size = 2) => {
    const l = text.split("\n"), here = l[n - 1] ?? "", wide = (t: string) => (/^\s*/.exec(t)?.[0] ?? "").replaceAll("\t", " ".repeat(size)).length;
    const less = (from: number, cols: number) => { for (let i = from - 1; i >= 1; i--) { const t = l[i - 1] ?? ""; if (t.trim() && wide(t) < cols) return { n: i, text: t }; } return null; };
    return around(less, n, wide(here), size).map((a) => `${a.line} ${a.name}`);
  };
  expect(names(JS, 4)).toEqual(["1 A", "2 one"]);
  expect(names(JS, 10)).toEqual(["1 A"]);
  expect(names(JS, 1)).toEqual([]);
  expect(names("export function a(\n  x: number,\n  y: number,\n): void {\n  if (x) {\n  } else {\n    b();\n  }\n}", 7)).toEqual(["1 a"]);
  expect(names("class A:\n    def f(self, a,\n          b):\n        # note\n        x = 1\n", 5, 4)).toEqual(["1 A", "2 f"]);
  expect(names("static int\nadd(int a)\n{\n#ifdef X\n\tif (a) {\n\t\tb();", 6, 4)).toEqual(["2 add"]);
  expect(names("namespace a\n{\n    class B\n    {\n        void C()\n        {\n            d();", 7, 4)).toEqual(["1 a", "3 B", "5 C"]);
  expect(fewer(Array.from({ length: 6 }, (_, i) => ({ line: i, name: `n${i}` }))).map((a) => a?.name ?? "…")).toEqual(["n0", "…", "n4", "n5"]);
  expect([hasNames("python"), hasNames("markdown"), hasNames(null)]).toEqual([true, false, false]);
});

it("stray white space: at the end, and of the other kind at the start", () => {
  expect(strays("a = 1  ", two)).toEqual([{ from: 5, to: 7, kind: "end" }]);
  expect(strays("   ", two)).toEqual([{ from: 0, to: 3, kind: "end" }]);
  expect(strays("  \ta", two)).toEqual([{ from: 2, to: 3, kind: "mixed" }]);
  expect(strays("    a", TABS)).toEqual([{ from: 0, to: 4, kind: "mixed" }]);
  expect(strays("  \ta", TABS)).toEqual([{ from: 0, to: 2, kind: "mixed" }]);
  for (const fine of ["\t\t  aligned", " * note", "\ta\tb", ""]) expect(strays(fine, TABS), fine).toEqual([]);
  expect(strays("  a\tb", two)).toEqual([]);
});

it("what was read upwards is remembered right, through any scrolling and typing", () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const line = () => (rnd(9) ? `${"  ".repeat(rnd(5))}x${rnd(9)}` : "");
  let state = EditorState.create({ doc: Array.from({ length: 200 }, line).join("\n") });
  const up = new Upwards();
  for (let i = 0; i < 4_000; i++) {
    if (!rnd(4)) {
      const from = rnd(state.doc.length + 1), to = Math.min(state.doc.length, from + rnd(12));
      state = state.update({ changes: { from, to, insert: rnd(2) ? "" : `\n${line()}\n${line()}` } }).state;
      up.cut(state.doc.lineAt(from).number);
      if (state.doc.lines < 50) { state = EditorState.create({ doc: Array.from({ length: 200 }, line).join("\n") }); up.cut(1); }
    }
    const n = 1 + rnd(state.doc.lines), cols = 1 + rnd(8);
    let want: number | null = null;
    for (let k = n - 1; k >= 1 && want === null; k--) { const t = state.doc.line(k).text; if (t.trim() && (/^ */.exec(t)?.[0].length ?? 0) < cols) want = k; }
    expect(up.less(state, n, cols)?.n ?? null, `step ${i}`).toBe(want);
  }
});
