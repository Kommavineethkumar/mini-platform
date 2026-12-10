// @vitest-environment happy-dom
// Putting a snippet or symbol at the cursor (flow SRC-11, CONTRACT § 5 "Inserting text at the cursor"): the shell's
// `text.insert {text}` is answered by the SDK itself for every app. The text goes at the caret of the focused typing field,
// never into a password, read-only or disabled one, never on a run's call, and an app's own handler wins.
import { afterEach, describe, expect, it } from "vitest";
import { TEXT_INSERT_MAX, focusedIn, insertAtCaret, isTypingField, parseTextInsertAnswer, parseTextInsertRequest } from "@mini/types/textInsert";
import { insertText } from "../src/textInsert";
import { readyMini, tick } from "./harness";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const add = <T extends HTMLElement>(el: T): T => { document.body.append(el); return el; };
afterEach(() => { document.body.replaceChildren(); });

function input(value: string, type?: string): HTMLInputElement {
  const el = document.createElement("input");
  if (type) el.type = type;
  el.value = value;
  return add(el);
}

describe("the insert request's check (shared with the shell)", () => {
  it("takes a non-empty string up to the limit and reads only inserted: true as inserted", () => {
    expect(parseTextInsertRequest({ text: "→" })).toEqual({ text: "→" });
    expect(parseTextInsertRequest({ text: "" })).toBeNull();
    expect(parseTextInsertRequest({ text: "x".repeat(TEXT_INSERT_MAX + 1) })).toBeNull();
    expect(parseTextInsertRequest({ text: 3 })).toBeNull();
    expect(parseTextInsertRequest(null)).toBeNull();
    expect(parseTextInsertAnswer({ inserted: true })).toEqual({ inserted: true });
    expect(parseTextInsertAnswer({ inserted: "yes" })).toEqual({ inserted: false });
    expect(parseTextInsertAnswer(undefined)).toEqual({ inserted: false });
  });

  it("knows a typing field: text boxes and editable regions, never a password, read-only, disabled or non-text one", () => {
    expect(isTypingField(input("a"))).toBe(true);
    expect(isTypingField(input("a", "search"))).toBe(true);
    expect(isTypingField(add(document.createElement("textarea")))).toBe(true);
    const region = add(document.createElement("div"));
    region.setAttribute("contenteditable", "true");
    expect(isTypingField(region)).toBe(true);
    expect(isTypingField(input("secret", "password"))).toBe(false);
    expect(isTypingField(input("3", "number"))).toBe(false);
    expect(isTypingField(input("x", "checkbox"))).toBe(false);
    const ro = input("a"); ro.readOnly = true;
    expect(isTypingField(ro)).toBe(false);
    const off = add(document.createElement("textarea")); off.disabled = true;
    expect(isTypingField(off)).toBe(false);
    expect(isTypingField(add(document.createElement("button")))).toBe(false);
    expect(isTypingField(null)).toBe(false);
  });
});

describe("inserting at the caret", () => {
  it("replaces the selection in a text box, leaves the caret after it and fires input as typing would", () => {
    const el = input("Ship it now");
    const seen: string[] = [];
    el.addEventListener("input", () => seen.push(el.value));
    el.setSelectionRange(5, 7); // "it"
    expect(insertAtCaret(el, "🚢")).toBe(true);
    expect(el.value).toBe("Ship 🚢 now");
    expect(el.selectionStart).toBe(5 + "🚢".length);
    expect(seen).toEqual(["Ship 🚢 now"]);
  });

  it("uses the caret kept before focus left, not wherever it is now", () => {
    const el = add(document.createElement("textarea"));
    el.value = "a b";
    el.setSelectionRange(0, 0);
    expect(insertAtCaret(el, "→", { start: 1, end: 1 })).toBe(true);
    expect(el.value).toBe("a→ b");
  });

  it("keeps a kept caret inside the text", () => {
    const el = input("ab");
    expect(insertAtCaret(el, "!", { start: 9, end: 12 })).toBe(true);
    expect(el.value).toBe("ab!");
  });

  it("puts text at the end of an editable region with no caret in it, and at the kept range when there is one", () => {
    const region = add(document.createElement("div"));
    region.setAttribute("contenteditable", "true");
    region.textContent = "Hello";
    let fired = 0;
    region.addEventListener("input", () => fired++);
    expect(insertAtCaret(region, " world")).toBe(true);
    expect(region.textContent).toBe("Hello world");
    const range = document.createRange();
    range.setStart(must(region.firstChild), 0);
    range.collapse(true);
    expect(insertAtCaret(region, ">")).toBe(true); // the caret is now after " world"
    expect(region.textContent).toBe("Hello world>");
    expect(insertAtCaret(region, "<", range)).toBe(true);
    expect(region.textContent?.startsWith("<")).toBe(true);
    expect(fired).toBe(3);
  });

  it("inserts nothing into a field that is gone, or a password field", () => {
    const gone = document.createElement("input");
    expect(insertAtCaret(gone, "x")).toBe(false);
    const pw = input("", "password");
    expect(insertAtCaret(pw, "x")).toBe(false);
    expect(pw.value).toBe("");
    expect(insertAtCaret(input("a"), "")).toBe(false);
  });

  it("finds the focused element through an open shadow root", () => {
    const host = add(document.createElement("div"));
    const shadow = host.attachShadow({ mode: "open" });
    const inner = document.createElement("input");
    shadow.append(inner);
    inner.focus();
    expect(focusedIn(document)).toBe(inner);
  });

  it("answers not inserted with no focused typing field or malformed args", () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(insertText(document, { text: "x" })).toEqual({ inserted: false });
    const b = add(document.createElement("button"));
    b.focus();
    expect(insertText(document, { text: "x" })).toEqual({ inserted: false });
    const el = input("");
    el.focus();
    expect(insertText(document, { nope: 1 })).toEqual({ inserted: false });
    expect(insertText(undefined, { text: "x" })).toEqual({ inserted: false });
    expect(el.value).toBe("");
  });
});

describe("text.insert over the bridge", () => {
  const start = () => readyMini(undefined, { document });
  const results = (fromApp: { type?: string; re?: unknown; output?: unknown; error?: { code?: unknown } }[]) =>
    fromApp.filter((m) => m.type === "commandResult").map((m) => [m.re, m.output ?? null, m.error?.code ?? null]);

  it("is answered by the SDK with no handler, typing into the focused field", async () => {
    const { shell } = await start();
    const el = input("Thanks ");
    el.focus();
    el.setSelectionRange(7, 7);
    await tick(120); // past the startup wait for handlers
    shell.send({ type: "command", name: "text.insert", id: "t1", args: { text: "🙏" } });
    await tick(20);
    expect(el.value).toBe("Thanks 🙏");
    expect(results(shell.fromApp)).toEqual([["t1", { inserted: true }, null]]);
  });

  it("never types on a run's call (an invocation, a task or an actor)", async () => {
    const { shell } = await start();
    const el = input("");
    el.focus();
    await tick(120);
    shell.send({ type: "command", name: "text.insert", id: "r1", args: { text: "x" }, invocation: "inv_1" });
    shell.send({ type: "command", name: "text.insert", id: "r2", args: { text: "x" }, task: "run_1" });
    shell.send({ type: "command", name: "text.insert", id: "r3", args: { text: "x" }, actor: { kind: "agent" } });
    await tick(20);
    expect(el.value).toBe("");
    expect(results(shell.fromApp)).toEqual([["r1", { inserted: false }, null], ["r2", { inserted: false }, null], ["r3", { inserted: false }, null]]);
  });

  it("lets the app's own handler answer instead", async () => {
    const { mini, shell } = await start();
    mini.handle("text.insert", () => ({ inserted: true, by: "app" }));
    shell.send({ type: "command", name: "text.insert", id: "t3", args: { text: "x" } });
    await tick(20);
    expect(results(shell.fromApp)).toEqual([["t3", { inserted: true, by: "app" }, null]]);
  });
});
