// To-dos in your code (Labs, `labsCodeTodos`), finding them: which words of which comments, in each kind of file, what they say, the
// task made from one, and what goes when one is taken out.
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { loadLang } from "../src/lang";
import { langOf } from "../src/paths";
import { asTask, type Todo, todosIn, wordsOf } from "../src/todos/find";

async function read(name: string, raw: string): Promise<{ text: string; todos: Todo[] }> {
  const lang = await loadLang(langOf(name)), state = EditorState.create({ doc: raw, extensions: lang ?? [] }), text = state.doc.toString();
  return { text, todos: todosIn(text, ensureSyntaxTree(state, state.doc.length, 5000), langOf(name)) };
}
const said = async (name: string, text: string) => (await read(name, text)).todos.map((t) => `${t.line}${t.toLine > t.line ? `-${t.toLine}` : ""}: ${wordsOf(t)}`);
/** The text once its first to-do is taken out. */
const without = async (name: string, raw: string, n = 0) => { const { text, todos } = await read(name, raw), o = todos[n]?.out; if (!o) throw new Error("no to-do"); return text.slice(0, o.from) + text.slice(o.to); };

describe("which comments", () => {
  it.each([
    ["a.ts", 'const a = "TODO: no"; // TODO: yes\n/* FIXME twice */\nconst TODO = `HACK // TODO no`;\n', ["1: yes", "2: twice"]],
    ["a.tsx", "const a = <p>\n  {/* TODO: a tag */}\n  TODO: words of the page\n</p>;\n", ["2: a tag"]],
    ["a.py", 's = "# TODO: no"\n# TODO(mara): yes\nx = 1  # XXX odd\n"""TODO: words"""\n', ["2: yes", "3: odd"]],
    ["a.html", "<p>TODO: no</p>\n<!-- TODO: yes -->\n<script>\n// HACK: in here\n</script>\n", ["2: yes", "4: in here"]],
    ["a.css", "/* TODO: smaller */\na { content: 'TODO: no' }\n", ["1: smaller"]],
    ["a.sql", "-- TODO: an index\nselect 'TODO: no';\n", ["1: an index"]],
    ["a.lua", "-- TODO: lua\nlocal s = 'TODO: no'\n", ["1: lua"]],
    ["a.ini", "; TODO: ports\nname = TODO: no\n", ["1: ports"]],
    ["a.sh", "# TODO: quote it\necho 'TODO: no'\n", ["1: quote it"]],
    ["a.rs", '// TODO: borrow\nlet s = "// TODO: no";\n', ["1: borrow"]],
    ["a.yaml", "# To do: names\na: 'TODO: no'\n", ["1: names"]],
    ["tsconfig.jsonc", '{ "a": "// TODO: no", // TODO: strict\n}\n', ["1: strict"]],
    ["a.swift", "/*\n * TODO: one\n */\nlet a = 1\n", ["2: one"]],
    ["a.md", "TODO: no\n\n<!-- TODO: yes -->\n\n```js\n// TODO: a sample\n```\n", ["3: yes"]],
    ["a.txt", "// TODO: plain words\n", []],
  ])("%s", async (name, text, want) => { expect(await said(name, text)).toEqual(want); });

  it("takes the word where people write it, and not in the middle of a sentence", async () => {
    expect(await said("a.ts", "// the TODO list\n\n// Slow. TODO: keep the answer\n\n// to do: later\n\n// We have to do: this\n\n// todo: small\n\n// todos are here\n\n/** @todo a tag */\n\n// TODOS\n")).toEqual(["3: keep the answer", "5: later", "9: small", "13: a tag"]);
  });
  it("goes on over the lines of one comment, to an empty line, a tag or the next to-do", async () => {
    expect(await said("a.ts", "// TODO: long boats need\n// two berths\n//\n// Something else.\n  // TODO: a\n  // FIXME b\n// c\n")).toEqual(["1-2: long boats need two berths", "5: a", "6: b"]);
    expect(await said("a.ts", "/**\n * What it is.\n * TODO: first\n *   second\n * @param a one\n */\n")).toEqual(["3-4: first second"]);
    expect(await said("a.ts", "// TODO: one\n/** What b does. */\nb();\n")).toEqual(["1: one"]);
    expect(await said("a.ts", "a(); // TODO: one\nb(); // about b\n")).toEqual(["1: one"]);
  });
  it("reads the line breaks of Windows", async () => { expect(await said("a.ts", "a();\r\n// TODO: one\r\n// two\r\n\r\n// XXX three\r\n")).toEqual(["2-3: one two", "5: three"]); });
});

describe("as a task", () => {
  const of = async (comment: string) => asTask((await read("a.ts", comment)).todos[0] as Todo, "src/slots.ts");
  it("tidies the words", async () => {
    expect(await of("// TODO(mara): long boats need two berths side by side.")).toEqual({ title: "Long boats need two berths side by side", notes: "From src/slots.ts, line 1" });
    expect((await of("// FIXME - why?")).title).toBe("Why?");
    expect((await of("// TODO: freeBerths is slow")).title).toBe("freeBerths is slow");
    expect((await of("// TODO")).title).toBe("Look at slots.ts, line 1");
  });
  it("keeps all the words of a longer one in the description", async () => {
    expect(await of("// TODO: ask Tom\n// about the tides")).toEqual({ title: "Ask Tom about the tides", notes: "From src/slots.ts, line 1\n\nask Tom\nabout the tides" });
    const long = `long boats ${"need more room ".repeat(12)}today`, t = await of(`// TODO: ${long}`);
    expect(t.title.length).toBeLessThanOrEqual(101);
    expect(t.title).toMatch(/^Long boats need more room .*(need|more|room)…$/);
    expect(t.notes).toBe(`From src/slots.ts, line 1\n\n${long}`);
    expect((await of(`// TODO: Ask Tom about it. ${long}`)).title).toBe("Ask Tom about it");
  });
});

describe("taking it out", () => {
  it.each([
    ["whole lines", "a.ts", "a();\n  // TODO: one\n  // two\nb();\n", "a();\nb();\n"],
    ["behind some code", "a.ts", "a();  // TODO: one\nb();\n", "a();\nb();\n"],
    ["before some code", "a.ts", "f(/* TODO: one */ x);\n", "f( x);\n"],
    ["the last line", "a.ts", "a();\n// TODO: one", "a();"],
    ["a block of its own", "a.ts", "a();\n/**\n * TODO: one\n */\nb();\n", "a();\nb();\n"],
    ["a line of a longer block", "a.ts", "/**\n * What.\n * TODO: one\n * two\n *\n * More.\n */\n", "/**\n * What.\n *\n * More.\n */\n"],
    ["the end of a longer block", "a.ts", "/* What.\n   TODO: one */\nb();\n", "/* What.\n */\nb();\n"],
    ["the start of a longer block", "a.ts", "/* TODO: one\n\n   What. */\n", "/*\n\n   What. */\n"],
    ["behind other words", "a.ts", "// Slow. TODO: keep it\nb();\n", "// Slow.\nb();\n"],
    ["a line of several", "a.py", "# What.\n# TODO: one\n\nx = 1\n", "# What.\n\nx = 1\n"],
    ["between tags", "a.tsx", "const a = <p>\n  {/* TODO: one */}\n  b\n</p>;\n", "const a = <p>\n  b\n</p>;\n"],
    ["in braces of the code", "a.ts", "function a()\n{/* TODO: one */}\n", "function a()\n{}\n"],
    ["in a page", "a.html", "<p>\n<!-- TODO: one -->\n</p>\n", "<p>\n</p>\n"],
    ["a reader without a tree", "a.swift", "a()\n/*\n * TODO: one\n */\nb()\n", "a()\nb()\n"],
  ])("%s", async (_what, name, text, want) => { expect(await without(name, text)).toBe(want); });
});
