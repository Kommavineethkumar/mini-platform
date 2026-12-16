import { CONDENSE_LIMITS, keepPassages, wordCount, worthCondensing } from "@mini/types";
import { expect, it } from "vitest";
import { replyForZoom } from "../src/ui/zoomModel";

const prose = "The fictional harbour timetable lists morning and afternoon meetings with a separate note for each location. ".repeat(4).trim();
const inline = "__cedar_topic__";
const block = "const label = '**Cedar**';";

it.each([
  { name: "inline identifier", code: inline, markdown: `The label is \`${inline}\`.` },
  { name: "short fenced literal", code: block, markdown: ["```js", block, "```"].join("\n") },
])("keeps an exact $name in the Short source and its accepted passages", ({ code, markdown }) => {
  const prepared = replyForZoom(`${prose}\n\n${markdown}`);
  expect(prepared.codeSafe).toBe(true);
  expect(prepared.keep).toEqual([code]);
  expect(worthCondensing(prepared.text, "short")).toBe(true);
  expect({
    exactInSource: prepared.text.includes(code),
    acceptedKeep: keepPassages(prepared.text, prepared.keep),
  }).toEqual({ exactInSource: true, acceptedKeep: [code] });
});

it("keeps ordinary prose normalization and word counting unchanged", () => {
  const prepared = replyForZoom("# Harbour notes\n\n- **Cedar** meets [Maple](#local)\n- __Station__ follows quickly.", "short");
  expect(prepared).toEqual({ text: "Harbour notes\n\nCedar meets Maple\nStation follows quickly.", keep: [], codeSafe: true });
  expect(wordCount(prepared.text)).toBe(8);
  expect(worthCondensing(prepared.text, "short")).toBe(false);
});

it("continues to fall back to the full reply when a fenced passage is too long to keep", () => {
  const literal = "Cedar".repeat(CONDENSE_LIMITS.keepChars);
  const prepared = replyForZoom([prose, "", "```text", literal, "```"].join("\n"));
  expect(prepared.codeSafe).toBe(false);
  expect(prepared.keep).toEqual([]);
});

it("leaves marker-like source prose intact while preserving inline code", () => {
  const markerLike = "\ue0000\ue000 and \ue0010\ue001";
  const prepared = replyForZoom(`Reference ${markerLike} and \`${inline}\`.`);
  expect(prepared.codeSafe).toBe(true);
  expect(prepared.text).toBe(`Reference ${markerLike} and ${inline}.`);
  expect(keepPassages(prepared.text, prepared.keep)).toEqual([inline]);
});

it("keeps code whitespace and embedded backticks separate from prose emphasis", () => {
  const padded = "  __cedar_topic__  ";
  const literal = ["  const label = '**Cedar**';", "", "", "  const note = '`Maple`';  ", ""].join("\n");
  const markdown = [`**Harbour notes** and \`${padded}\`.`, "", "```text", literal, "```"].join("\n");
  const prepared = replyForZoom(markdown);
  expect(prepared.codeSafe).toBe(true);
  expect(prepared.text).toBe(`Harbour notes and ${padded}.\n\n${literal}`);
  expect(keepPassages(prepared.text, prepared.keep)).toEqual([literal.trim(), padded.trim()]);
});

it.each(["line", "full"] as const)("leaves the existing %s preparation unchanged", (level) => {
  const markdown = [`Keep \`${inline}\`.`, "", "```js", block, "```"].join("\n");
  expect(replyForZoom(markdown, level)).toEqual({
    text: "Keep cedar_topic.\n\nconst label = 'Cedar';",
    keep: [block, inline],
    codeSafe: true,
  });
});
