// @vitest-environment happy-dom
// Someone is taken out of a team while they write: the shell asks each view for the words still in its boxes before it closes them
// (CONTRACT § 5, "Words not sent when a workspace is gone"). Only what the person typed, never a password, and never for a run.
import { afterEach, expect, it } from "vitest";
import { parseTypedWords, TYPED_WORDS_MAX } from "@mini/types/typedWords";
import { noteTyped, typedWords } from "../src/typedWords";
import { readyMini, tick } from "./harness";

afterEach(() => { document.body.replaceChildren(); });
function box(tag: "input" | "textarea", type?: string) {
  const el = document.createElement(tag) as HTMLInputElement;
  if (type) el.type = type;
  document.body.append(el);
  return { el, type: (value: string) => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); } };
}

it("gives back what is typed and still in its box", () => {
  const off = noteTyped(document);
  const comment = box("textarea"), title = box("input"), untouched = box("textarea"), sent = box("textarea"), gone = box("textarea");
  untouched.el.value = "What a teammate wrote";
  comment.type("Check the sizes "); title.type("Order paper"); gone.type("closed"); gone.el.remove();
  sent.type("Sent already"); sent.el.value = "";
  expect(typedWords(document)).toEqual({ text: "Check the sizes\n\nOrder paper" });
  off();
  expect(typedWords(document)).toEqual({ text: "" });
});

it("leaves out a password and a search", () => {
  const off = noteTyped(document);
  box("input", "password").type("secret"); box("input", "search").type("paper");
  expect(typedWords(document)).toEqual({ text: "" });
  off();
});

it("reads an answer strictly", () => {
  expect(parseTypedWords({ text: " a " })).toBe("a");
  expect(parseTypedWords({ text: "x".repeat(TYPED_WORDS_MAX + 5) })).toHaveLength(TYPED_WORDS_MAX);
  for (const v of [null, "a", { text: 3 }, {}]) expect(parseTypedWords(v)).toBe("");
});

it("is answered by the SDK for every app, and never for a run", async () => {
  const { shell } = await readyMini(undefined, { document });
  box("textarea").type("Check the sizes");
  await tick(120); // past the startup wait for handlers
  shell.send({ type: "command", name: "typed.words", id: "w1", args: {} });
  shell.send({ type: "command", name: "typed.words", id: "w2", args: {}, task: "tsk_1" });
  await tick(20);
  const said = shell.fromApp.filter((m: { type?: string }) => m.type === "commandResult").map((m: { re?: unknown; output?: unknown }) => [m.re, m.output]);
  expect(said).toEqual([["w1", { text: "Check the sizes" }], ["w2", { text: "" }]]);
});
