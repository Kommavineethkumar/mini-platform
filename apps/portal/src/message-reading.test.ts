import { expect, it } from "vitest";
import type { ChatMessage } from "@mini/types";
import { goesOn, RUN_MS } from "./messageRuns";
import { LONG_LINES, partsOf, startOfLong } from "./messageText";

const msg = (more: object = {}): ChatMessage => ({ id: "m", conversation: "c", seq: 1, from: "user:bea", body: "x", mentions: [], hops: 0, at: 1000, ...more }) as unknown as ChatMessage;

it("messages in a row by one person go on from the one above, until a pause", () => {
  expect(goesOn(msg(), msg({ at: 2000 }))).toBe(true);
  expect(goesOn(msg(), msg({ at: 1000 + RUN_MS }))).toBe(true);
  expect(goesOn(msg(), msg({ at: 1001 + RUN_MS }))).toBe(false);
  expect(goesOn(undefined, msg())).toBe(false);
  expect(goesOn(msg(), msg({ from: "user:amy", at: 2000 }))).toBe(false);
});

it.each([
  ["a reply", {}, { replyTo: "m0" }], ["one that was changed", {}, { edited: 3000 }], ["one with a subject", {}, { subject: "Hello" }], ["one not sent yet", {}, { pending: true, clientId: "k" }],
  ["one taken back", {}, { removed: true }], ["one after a line of the Portal", { notice: { kind: "x" } }, {}], ["one a bot sent for them", {}, { via: { kind: "agent" } }], ["one after a message taken back", { removed: true }, {}],
])("%s keeps its own name and time", (_what, above, more) => {
  expect(goesOn(msg(above), msg({ at: 2000, ...more }))).toBe(false);
});

it("code between marks is code, and the rest is words", () => {
  expect(partsOf("Look:\n```ts\nconst a = 1;\n\n  b()\n```\nand `npm test` after")).toEqual([
    { text: "Look:" }, { code: "const a = 1;\n\n  b()", block: true }, { text: "and " }, { code: "npm test", block: false }, { text: " after" }]);
  expect(partsOf("```\none\n```")).toEqual([{ code: "one", block: true }]);
  expect(partsOf("plain words")).toEqual([{ text: "plain words" }]);
  expect(partsOf("")).toEqual([]);
});

it("marks that are not closed stay the words they are", () => {
  for (const body of ["it costs `5", "```\nnever closed", "a ``` in a line"]) expect(partsOf(body)).toEqual([{ text: body }]);
});

it("only a very long message is cut, at a word, and code in it stays code", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
  expect(startOfLong(lines(LONG_LINES))).toBeUndefined();
  expect(startOfLong(lines(LONG_LINES + 1))).toBe(`${lines(10)}…`);
  const words = startOfLong("word ".repeat(500)) ?? "";
  expect(words.length).toBeLessThan(720);
  expect(words.endsWith("word…")).toBe(true);
  const code = startOfLong(`Log:\n\`\`\`\n${lines(40)}\n\`\`\``) ?? "";
  expect(partsOf(code).at(-1)).toMatchObject({ block: true });
});
