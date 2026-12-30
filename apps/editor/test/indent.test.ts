// How a file is indented, read from real-looking files; what `.editorconfig` says; and turning one kind into another.
import { expect, it } from "vitest";
import { endingsForSave, keepLineEndings } from "../src/grid/eol";
import { convertIndent, type LineChange } from "../src/indent/convert";
import { defaultIndent, detectIndent, type Indent, indentLabel } from "../src/indent/detect";
import { globToRegExp, indentByRules, parseEditorConfig, rulesFor, tidyForSave } from "../src/indent/editorconfig";
import { landing, reindent } from "../src/indent/paste";
import { worked } from "./cpu";

const TABS: Indent = { tabs: true, size: 4 }, two: Indent = { tabs: false, size: 2 }, four: Indent = { tabs: false, size: 4 };
const apply = (text: string, changes: readonly LineChange[]): string => [...changes].reverse().reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text);

const PYTHON = `"""Stalls at the market.

  Laid out by eye:
     a   b
"""
import os


class Rota:
    """Who stands where."""

    def __init__(self, people, stalls=None, start="09:00",
                 end="17:00"):
        self.people = people
        self.names = [p.name for p in people
                      if p.name]

    def find(self, name):
        for p in self.people:
            if p.name == name:
                return p
        return None
`;
const TS = `/**
 * A comment block.
 *   with its own shape
 */
export function a(x: number,
                  y: number) {
  const b = {
    c: 1,
    d: [
      1,
    ],
  };
  return fetch(url)
    .then((r) => r.json());
}
`;
const GO = "package main\n\nimport (\n\t\"fmt\"\n)\n\nfunc main() {\n\tfor i := range 3 {\n\t\tfmt.Println(i,\n\t\t    \"x\")\n\t}\n}\n";
const YAML2 = "on:\n  push:\n    branches: [main]\njobs:\n  build:\n    steps:\n      - name: a\n        run: |\n          echo hi\n      - uses: b\n";
const YAML4 = "services:\n    web:\n        image: a\n        ports:\n            - name: x\n              port: 1\n            - name: y\n              port: 2\n    db:\n        image: b\n";

it("reads tabs or spaces, and how many, past comments and what is lined up by eye", () => {
  expect(detectIndent(PYTHON, "python")).toEqual(four);
  expect(detectIndent(TS, "typescript")).toEqual(two);
  expect(detectIndent(GO, "go")).toEqual(TABS);
  expect(detectIndent(YAML2, "yaml")).toEqual(two);
  expect(detectIndent(YAML4, "yaml")).toEqual(four);
  expect(detectIndent("all: a b\n\tcc -c a.c\n\tcc -c b.c\n", "makefile")).toEqual(TABS);
  expect(detectIndent("a {\n   b: c;\n}\nd {\n   e: f;\n}\n", "css")).toEqual({ tabs: false, size: 3 });
  expect(detectIndent("int main() {\n        return 0;\n}\nint f() {\n        return 1;\n}\n", "c")).toEqual({ tabs: false, size: 8 });
  expect(detectIndent("{\n \"a\": {\n  \"b\": 1\n },\n \"c\": {\n  \"d\": 1\n }\n}\n", "json")).toEqual({ tabs: false, size: 1 });
  // A long comment block does not outvote four lines of code.
  expect(detectIndent(`/*\n${"  a\n    b\n".repeat(50)}*/\nvoid f() {\n    if (x) {\n        y();\n    }\n}\n`, "c")).toEqual(four);
  expect(detectIndent("void f() {\r\n    if (x) {\r\n        y();\r\n    }\r\n}\r\n", "c")).toEqual(four);
});

it("says nothing where there is nothing to read, and the language decides", () => {
  for (const [t, l] of [["", "python"], ["a = 1\nb = 2\n", "python"], ["foo(a,\n    b)\n", "javascript"], ["1. one\n   more\n2. two\n   more\n", "markdown"], ["```py\nif a:\n        b\n```\n", "markdown"], ["-a\n+    b\n", "diff"]] as const) expect(detectIndent(t, l), t).toBeNull();
  expect(detectIndent("- a\n    - b\n    - c\n- d\n    - e\n", "markdown")).toEqual(four);
  expect(detectIndent("- a\n  text under it\n  - b\n", "markdown")).toEqual(two);
  expect([defaultIndent("python"), defaultIndent("go"), defaultIndent("makefile"), defaultIndent("typescript"), defaultIndent(null)]).toEqual([four, TABS, TABS, two, two]);
  expect([indentLabel(four), indentLabel(TABS)]).toEqual(["Spaces: 4", "Tabs"]);
});

it("there and back again: a file turned into another indentation and back is the same file", () => {
  for (const [text, from] of [[PYTHON, four], [TS, two], [GO, TABS], [YAML2, two]] as const) for (const to of [TABS, two, four, { tabs: false, size: 8 }]) {
    // Two leftover spaces read as a step of two, and Go's line lined up after its tabs as a third: those cannot come back.
    if ((text === PYTHON && to === two) || (text === GO && to !== TABS)) continue;
    const there = apply(text, convertIndent(text, from, to)), back = apply(there, convertIndent(there, to, from));
    expect(there.split("\n").map((l) => l.trimStart())).toEqual(text.split("\n").map((l) => l.trimStart()));
    expect(back).toBe(text);
  }
  const tabbed = "a {\n\tb {\n\t\tc\n\t}\n}\n";
  const spaced = apply(tabbed, convertIndent(tabbed, TABS, four));
  expect(spaced).toBe("a {\n    b {\n        c\n    }\n}\n");
  expect(apply(spaced, convertIndent(spaced, four, TABS))).toBe(tabbed);
  expect(convertIndent(tabbed, TABS, TABS)).toEqual([]);
});

it(".editorconfig patterns mean what the standard says", () => {
  const hit = (glob: string, path: string) => !!rulesFor(path, (d) => (d === "" ? parseEditorConfig(`[${glob}]\nindent_size=3`) : null));
  const table: [string, string, boolean][] = [
    ["*", "a/b/c.py", true], ["*.py", "a.py", true], ["*.py", "a/b/c.py", true], ["*.py", "a.pyc", false], ["*.{js,ts}", "x/a.ts", true], ["*.{js,ts}", "a.tsx", false], ["{package.json,*.yml}", ".github/ci.yml", true],
    ["src/*.ts", "src/a.ts", true], ["src/*.ts", "src/b/a.ts", false], ["src/**.ts", "src/b/a.ts", true], ["src/**/a.ts", "src/a.ts", true], ["src/**/a.ts", "src/x/y/a.ts", true], ["/a.ts", "a.ts", true], ["/a.ts", "b/a.ts", false],
    ["Makefile", "sub/Makefile", true], ["a?.txt", "ab.txt", true], ["a?.txt", "a/.txt", false], ["[ab].txt", "a.txt", true], ["[!ab].txt", "a.txt", false], ["[!ab].txt", "c.txt", true], ["f{1..3}.c", "f2.c", true], ["f{1..3}.c", "f4.c", false],
    ["{single}.c", "{single}.c", true], ["{single}.c", "single.c", false], ["{a,{b,c}}.c", "c.c", true], ["a\\*.c", "a*.c", true], ["a\\*.c", "ab.c", false], ["*.{", "a.{", true], ["a.b", "axb", false], ["lib/**", "lib/x/y", true], ["{*.md,docs/*}", "docs/x", true],
  ];
  for (const [glob, path, want] of table) expect(hit(glob, path), `${glob} on ${path}`).toBe(want);
  expect(globToRegExp("a".repeat(2_000))).toBeNull();
});

it("the nearest .editorconfig wins, up to the one that says root", () => {
  const files: Record<string, string> = {
    "": "\ufeff# top\nroot = true\n\n[*]\nindent_style = space\nindent_size = 4\ntrim_trailing_whitespace = true ; yes\ninsert_final_newline=TRUE\nend_of_line = lf\ncharset = utf-8\n\n[*.md]\ntrim_trailing_whitespace = false\n[*.{yml,yaml}]\nindent_size = 2\n[Makefile]\nindent_style = tab\n",
    web: "[*.ts]\nindent_size = 2\nend_of_line = unset\n", web2: "root = true\n[*]\nindent_style = tab\nindent_size = tab\ntab_width = 8\n",
  };
  const rules = (p: string) => rulesFor(p, (d) => (files[d] === undefined ? null : parseEditorConfig(files[d] ?? "")));
  expect(rules("a/b.py")).toEqual({ style: "space", size: 4, trim: true, finalNewline: true, eol: "\n" });
  expect(rules("a.md")).toMatchObject({ trim: false });
  expect(rules("web/x/a.ts")).toEqual({ style: "space", size: 2, trim: true, finalNewline: true });
  expect(rules("web2/a.ts")).toEqual({ style: "tab", size: "tab", tabWidth: 8 });
  expect(rulesFor("a.ts", () => null)).toBeUndefined();
  expect(rulesFor("a.ts", () => parseEditorConfig("nonsense\n[[[\n= 3\n[*\nindent_size = 0\nroot"))).toBeUndefined();

  expect(indentByRules(rules("a/b.py"), two, "python")).toEqual(four);
  expect(indentByRules(rules("web2/a.ts"), two, "typescript")).toEqual({ tabs: true, size: 8 });
  // Only half is said: the file's own lines fill in the rest.
  expect(indentByRules({ style: "space" }, { tabs: false, size: 3 }, "css")).toEqual({ tabs: false, size: 3 });
  expect(indentByRules({ size: 4 }, null, "go")).toEqual(TABS);
  expect(indentByRules({ trim: true }, null, "go")).toBeNull();
  // A shared "spaces everywhere" would break every rule of a makefile.
  expect(indentByRules({ style: "space", size: 2 }, null, "makefile")).toBeNull();
});

it("a Save trims line ends and ends the last line, only when it is asked to", () => {
  const save = (text: string, rules: Parameters<typeof tidyForSave>[1], not?: ReadonlySet<number>) => apply(text, tidyForSave(text, rules, not));
  expect(save("a  \n\t\nb\t\nc ", { trim: true, finalNewline: true })).toBe("a\n\nb\nc\n");
  expect(save("a  \nb  ", { trim: true })).toBe("a\nb");
  expect(save("a  \nb  ", { trim: true }, new Set([2]))).toBe("a\nb  ");
  expect(save("a\n  ", { trim: true, finalNewline: true })).toBe("a\n");
  expect(save("a", { finalNewline: true })).toBe("a\n");
  for (const same of ["", "a\n", "a  \n"]) expect(tidyForSave(same, { finalNewline: true })).toEqual([]);
  expect(tidyForSave("a  \nb", {})).toEqual([]);
});

it("line endings: an untouched file goes back byte for byte, an edited line keeps its kind", () => {
  const crlf = "a\r\n\tb\r\nc\r\n", mixed = "a\r\nb\nc\r\nd\r\n", plain = (s: string) => s.replace(/\r\n?/g, "\n");
  for (const disk of [crlf, mixed, GO, "a\rb\r", "no end", "", "\ufeffa\r\n"]) for (const eol of [undefined, "\n", "\r\n"]) expect(endingsForSave(disk, plain(disk), eol)).toBe(disk);
  expect(endingsForSave(crlf, "a\n\tB\nx\nc\n")).toBe("a\r\n\tB\r\nx\r\nc\r\n");
  expect(endingsForSave(mixed, "a\nb\nc\nd\ne\n")).toBe("a\r\nb\nc\r\nd\r\ne\r\n");
  expect(endingsForSave('say("it\'s)\r\nb\r\n', 'say("it\'s)\nB\n')).toBe('say("it\'s)\r\nB\r\n');
  expect(endingsForSave(crlf, "A\n\tb\nc\n", "\n")).toBe("A\n\tb\nc\n");
  expect(endingsForSave("a\nb\n", "A\nb\n", "\r\n")).toBe("A\r\nb\r\n");
});

it("pasted code starts where it lands and takes the file's own steps", () => {
  const at = (target: number, before = target) => ({ alone: true, before, target });
  const put = (text: string, where: Parameters<typeof reindent>[1], file: Indent, lang: Parameters<typeof reindent>[3] = "typescript") => apply(text, reindent(text, where, file, lang));
  // Whole lines from deep in another file, the caret already as far in as the block goes.
  expect(put("            if (a) {\n                b();\n            }", at(2), two)).toBe("if (a) {\n    b();\n  }");
  // Copied from its first letter on.
  expect(put("if (a) {\n                b();\n            }", at(2), two)).toBe("if (a) {\n    b();\n  }");
  expect(put("if x:\n            y()\n        z()", at(4), four, "python")).toBe("if x:\n        y()\n    z()");
  expect(put("def f():\n    return 1", at(4), four, "python")).toBe("def f():\n        return 1");
  // Tabs from a Go file into spaces, and back.
  expect(put("\tif a {\n\t\tb()\n\t}\n", at(4), four, "java")).toBe("if a {\n        b()\n    }\n");
  expect(put("  if (a) {\n    b();\n  }\n", at(4), TABS, "go")).toBe("if (a) {\n\t\tb();\n\t}\n");
  // A line put above another one, from the very start of the line.
  expect(put("a();\n", { alone: true, before: 0, target: 4 }, four)).toBe("    a();\n");
  // In the middle of a line only the lines after the first move.
  expect(put("[\n    1,\n    2,\n]", { alone: false, before: 0, target: 4 }, four, "python")).toBe("[\n        1,\n        2,\n    ]");
  // YAML keeps every column: text after a dash is lined up with it.
  expect(put("- name: a\n          run: b\n        - name: c\n          run: d", at(4), four, "yaml")).toBe("- name: a\n      run: b\n    - name: c\n      run: d");
  // Lined up by eye: where it hung from is not known, so it stays.
  for (const t of ["foo(a,\n        b)", "x\n  .then(a)\n  .then(b)", "one line", "a\n\n"]) expect(put(t, at(2), two)).toBe(t);
  expect(landing("def f():", "x = 1", four)).toBe(4);
  expect(landing("  a();", "  b();", two)).toBe(2);
  expect(landing("  a();", "}", two)).toBe(2);
  expect(landing("    return 1", null, four)).toBeNull();
  expect(landing("    return 1", "def g():", four)).toBeNull();
  expect(landing(null, null, four)).toBeNull();
});

it("a long file is read in an instant", () => {
  const long = `class A:\n${"    def f(self):\n        return 1\n\n".repeat(20_000)}`, t = worked();
  expect(detectIndent(long, "python")).toEqual(four);
  expect(worked() - t).toBeLessThan(60);
});

it("never joins a lone carriage return with the line break after it, so an empty line stays", () => {
  expect(endingsForSave("10%\r20%\ndone\n", "10%\n\n20%\ndone\n")).toBe("10%\r\r\n20%\ndone\n");
  const plain = (s: string) => s.replace(/\r\n?/g, "\n"), L = ["", "a", '"', 'x"y"', ","], E = ["\n", "\r\n", "\r"];
  let seed = 3;
  const pick = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 7) % n; };
  const some = (ends: string[]) => Array.from({ length: pick(7) }, () => `${L[pick(L.length)]}${ends[pick(ends.length)]}`).join("") + L[pick(L.length)];
  for (let i = 0; i < 5000; i++) {
    const disk = some(E), next = some(["\n"]);
    for (const out of [endingsForSave(disk, next), keepLineEndings(disk, next)]) expect(plain(out), JSON.stringify([disk, next])).toBe(next);
  }
});
