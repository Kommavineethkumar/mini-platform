// Bold, italic and links in Markdown (textMarks.ts). «» marks the selection, | the cursor.
import { EditorSelection, EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { toggleLink, toggleMark } from "../src/textMarks";

type Command = typeof toggleLink;
const read = (marked: string): EditorState => {
  const cursor = marked.indexOf("|"), from = marked.indexOf("«"), to = marked.indexOf("»") - 1;
  return EditorState.create({ doc: marked.replace(/[«»|]/g, ""), selection: cursor >= 0 ? EditorSelection.single(cursor) : EditorSelection.single(from, to) });
};
const write = (s: EditorState): string => {
  const { from, to, empty } = s.selection.main, t = s.doc.toString();
  return empty ? `${t.slice(0, from)}|${t.slice(from)}` : `${t.slice(0, from)}«${t.slice(from, to)}»${t.slice(to)}`;
};
const run = (command: Command, marked: string): string => {
  let state = read(marked);
  command({ state, dispatch: (tr) => { state = tr.state; } });
  return write(state);
};
const bold = toggleMark("bold"), italic = toggleMark("italic");

it.each([
  ["the «quick» fox", "the **«quick»** fox"],
  ["the« quick »fox", "the **«quick»** fox"], // a mark next to a space does not count in Markdown
  ["the qu|ick fox", "the **qu|ick** fox"],
  ["quick|", "**quick|**"],
  ["|quick", "**|quick**"],
  ["say «*hi*»", "say **«*hi*»**"],
])("makes %s bold, and the same press takes it off", (before, after) => {
  expect(run(bold, before)).toBe(after);
  expect(run(bold, after).replace(/[«»|]/g, "")).toBe(before.replace(/[«»|]/g, ""));
});

it("takes off marks that were selected with the words, and the underscore ones", () => {
  expect(run(bold, "a «**b c**» d")).toBe("a «b c» d");
  expect(run(bold, "a __«b»__")).toBe("a «b»");
  expect(run(bold, "a **_«b»_**")).toBe("a _«b»_");
  expect(run(italic, "a _«b»_")).toBe("a «b»");
});

it("keeps bold and italic apart", () => {
  expect(run(italic, "**«b»**")).toBe("***«b»***");
  expect(run(italic, "***«b»***")).toBe("**«b»**");
  expect(run(bold, "***«b»***")).toBe("*«b»*");
  expect(run(bold, "*«b»*")).toBe("***«b»***");
});

it("goes line by line, leaving list marks, boxes, hashes and empty lines alone", () => {
  const list = "«- [ ] milk\n\n1. bread \n## Later»", done = "- [ ] **«milk**\n\n1. **bread** \n## **Later»**";
  expect(run(bold, list)).toBe(done);
  expect(run(bold, done)).toBe("- [ ] «milk\n\n1. bread \n## Later»");
  expect(run(bold, "«**one**\ntwo»")).toBe("«**one**\n**two»**"); // part of it is bold: the rest joins it
});

it("opens an empty pair to type in where there is no word, and closes it again", () => {
  expect(run(bold, "a |")).toBe("a **|**");
  expect(run(bold, "a **|**")).toBe("a |");
  expect(run(italic, "|")).toBe("*|*");
  expect(run(bold, "a« »b")).toBe("a« »b");
});

it("makes a link with the cursor where the address goes, or where its words go, and takes it off again", () => {
  expect(run(toggleLink, "see «the plan» now")).toBe("see [the plan](|) now");
  expect(run(toggleLink, "see pl|an")).toBe("see [plan](|)");
  expect(run(toggleLink, "see «https://a.example/x»")).toBe("see [|](https://a.example/x)");
  expect(run(toggleLink, "a |")).toBe("a [|]()");
  expect(run(toggleLink, "see [«the plan»](https://a.example) now")).toBe("see «the plan» now");
  expect(run(toggleLink, "«one\ntwo»")).toBe("«one\ntwo»");
});

it("takes the mark off words in the middle of a longer marked text, and leaves the rest of it marked", () => {
  expect(run(bold, "**one «two» three**")).toBe("**one** «two» **three**");
  expect(run(bold, "**one tw|o three**")).toBe("**one** tw|o **three**");
  expect(run(bold, "**«one» two**")).toBe("«one» **two**");
  expect(run(bold, "a __one «two»__ b")).toBe("a __one__ «two» b");
  expect(run(italic, "*one «two» three*")).toBe("*one* «two» *three*");
  expect(run(italic, "**one «two» three**")).toBe("**one *«two»* three**");
  expect(run(bold, "**one** «two» **three**")).toBe("**one** **«two»** **three**");
});

it("takes a link off from any of its words, whatever its address holds, and never puts one link inside another", () => {
  expect(run(toggleLink, "see [the pl|an](https://a.example) now")).toBe("see «the plan» now");
  expect(run(toggleLink, "[a](x) and [the «plan» b](y)")).toBe("[a](x) and «the plan b»");
  expect(run(toggleLink, "[Mini|](https://a.example/Mini_(app))")).toBe("«Mini»");
  expect(run(toggleLink, "[|](x)")).toBe("|");
  expect(run(toggleLink, "[a](x) pl|an")).toBe("[a](x) [plan](|)");
  expect(run(toggleLink, "![a pl|an](x.png)")).toBe("![a pl|an](x.png)");
  expect(run(toggleLink, "- [x] pl|an")).toBe("- [x] [plan](|)");
});

it("changes nothing in a text that is only read", () => {
  const state = EditorState.create({ doc: "word", extensions: EditorState.readOnly.of(true) });
  for (const command of [bold, toggleLink]) expect(command({ state, dispatch: () => { throw new Error("changed"); } })).toBe(false);
});

it("makes one pair of words that have some marked already, and never takes the marks of two different pairs", () => {
  expect(run(bold, "«**one** and **two**»")).toBe("**«one and two»**");
  expect(run(bold, "**«one** and **two»**")).toBe("**«one and two»**");
  expect(run(bold, "«one **two** three»")).toBe("**«one two three»**");
  expect(run(bold, "«__one__ and *two*»")).toBe("**«one and *two*»**");
  expect(run(bold, "«***one*** two»")).toBe("**«*one* two»**");
  expect(run(italic, "«*one* and *two*»")).toBe("*«one and two»*");
  expect(run(italic, "«**one** and *two*»")).toBe("*«**one** and two»*");
  expect(run(italic, "«**one** and **two**»")).toBe("*«**one** and **two**»*");
  // Stars that are no marks stay: in code, escaped, or with spaces round them.
  expect(run(bold, "«a `x**y**z` b \\*\\*c\\*\\* 2 ** 3 ** 4»")).toBe("**«a `x**y**z` b \\*\\*c\\*\\* 2 ** 3 ** 4»**");
  expect(run(italic, "a_«b»_c")).toBe("a_*«b»*_c");
  for (const text of ["«**one two** three»", "«**one** two **three** four»"]) { const once = run(bold, text); expect(run(bold, once)).toBe(once.replaceAll("**", "")); }
});
