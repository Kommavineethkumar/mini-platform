// @vitest-environment happy-dom
// Putting a snippet or symbol at the cursor (flow SRC-11, CONTRACT § 5 "Inserting text at the cursor"): the shell's
// `text.insert {text}` is answered by the SDK itself for every app. The text goes at the caret of the focused typing field,
// never into a password, read-only or disabled one, never on a run's call, and an app's own handler wins.
import { afterEach, describe, expect, it, vi } from "vitest";
import { TEXT_INSERT_MAX, focusedIn, insertAtCaret, isTypingField, parseTextInsertAnswer, parseTextInsertRequest } from "@mini/types/textInsert";
import { insertText, noteField } from "../src/textInsert";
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

  it("keeps the spaces and line breaks at the ends of what a changed selection replaces, when asked", () => {
    const put = (keep?: "ends" | "breaks") => {
      const el = add(document.createElement("textarea"));
      el.value = "one\n two \nthree";
      el.setSelectionRange(3, 10); // "\n two \n"
      expect(insertAtCaret(el, "TWO", undefined, keep)).toBe(true);
      return el.value;
    };
    expect(put()).toBe("oneTWOthree");
    expect(put("ends")).toBe("one\n TWO \nthree");
    expect(put("breaks")).toBe("one\nTWO\nthree");
    const region = add(document.createElement("div"));
    region.setAttribute("contenteditable", "true");
    region.textContent = "one two three";
    const r = document.createRange();
    r.setStart(must(region.firstChild), 3); r.setEnd(must(region.firstChild), 8);
    expect(insertAtCaret(region, "2", r, "ends")).toBe(true);
    expect(region.textContent).toBe("one 2 three");
    // A caret with nothing selected has no ends, and a request naming anything else is taken without it.
    expect(parseTextInsertRequest({ text: "a", keep: "ends" })).toEqual({ text: "a", keep: "ends" });
    expect(parseTextInsertRequest({ text: "a", keep: "all" })).toEqual({ text: "a" });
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

  it("writes only over the text the new one was made from: another selection, or changed words, stay as they are", () => {
    const el = input("one two one");
    el.focus();
    el.setSelectionRange(3, 8); // " two ", reported without its ends
    expect(insertText(document, { text: "TWO", keep: "ends", was: "two" })).toEqual({ inserted: true });
    expect(el.value).toBe("one TWO one");
    el.setSelectionRange(0, 3); // the person went on to other words
    expect(insertText(document, { text: "TWO", keep: "ends", was: "two" })).toEqual({ inserted: false });
    el.value = "six TWO one"; el.setSelectionRange(0, 3); // the words under the selection changed
    expect(insertText(document, { text: "ONE", was: "one" })).toEqual({ inserted: false });
    el.setSelectionRange(3, 3); // nothing is selected any more
    expect(insertText(document, { text: "ONE", was: "one" })).toEqual({ inserted: false });
    expect(el.value).toBe("six TWO one");
    // A shell that does not say what it was made from is taken as before.
    el.setSelectionRange(0, 3);
    expect(insertText(document, { text: "1" })).toEqual({ inserted: true });
    expect(el.value).toBe("1 TWO one");
  });

  it("compares an editable region's words, not where its lines break", () => {
    const region = add(document.createElement("div"));
    region.setAttribute("contenteditable", "true"); region.tabIndex = 0;
    region.innerHTML = "<p>one</p><p>two</p>";
    const pick = () => { const r = document.createRange(); r.selectNodeContents(region); const s = must(document.getSelection()); s.removeAllRanges(); s.addRange(r); };
    region.focus(); pick();
    expect(insertText(document, { text: "x", was: "one\n\nthree" })).toEqual({ inserted: false });
    expect(region.innerHTML).toBe("<p>one</p><p>two</p>");
    pick();
    expect(insertText(document, { text: "x", was: "one\n\ntwo" })).toEqual({ inserted: true });
    expect(region.textContent).toBe("x");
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

// WebKit forgets a frame's focused element once the shell's own field has the keyboard, and gives nothing back with the frame.
describe("the field the keyboard left the frame from", () => {
  const settle = () => new Promise((r) => setTimeout(r, 5));
  /** The keyboard goes from `el`, as WebKit does it: the element loses focus, and whether the frame still has the keyboard. */
  async function leave(el: HTMLElement, frameKeeps = false) {
    const has = vi.spyOn(document, "hasFocus").mockReturnValue(frameKeeps);
    el.blur();
    await settle();
    has.mockRestore();
  }

  it("still takes the text, over what was selected in it", async () => {
    const off = noteField(document);
    const el = input("Ship it now");
    el.focus(); el.setSelectionRange(5, 7);
    await leave(el);
    expect(insertText(document, { text: "this" })).toEqual({ inserted: true });
    expect(el.value).toBe("Ship this now");
    off();
  });

  it("takes nothing once it was let go on purpose, pressed away from, or left for something else in the frame", async () => {
    const off = noteField(document);
    const el = input("a"), other = add(document.createElement("button"));
    el.focus();
    await leave(el, true); // the app let go of it: the frame still has the keyboard
    expect(insertText(document, { text: "x" })).toEqual({ inserted: false });
    el.focus();
    document.dispatchEvent(new Event("pointerdown"));
    await leave(el);
    expect(insertText(document, { text: "x" })).toEqual({ inserted: false });
    el.focus();
    await leave(el);
    other.focus(); other.blur();
    expect(insertText(document, { text: "x" })).toEqual({ inserted: false });
    expect(el.value).toBe("a");
    off();
  });

  it("never notes a password field, and forgets one that has gone from the page", async () => {
    const off = noteField(document);
    const pw = input("secret", "password");
    pw.focus();
    await leave(pw);
    expect(insertText(document, { text: "x" })).toEqual({ inserted: false });
    const el = input("a");
    el.focus();
    await leave(el);
    el.remove();
    expect(insertText(document, { text: "x" })).toEqual({ inserted: false });
    off();
  });
});
