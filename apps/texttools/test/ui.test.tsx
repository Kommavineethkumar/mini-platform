// @vitest-environment happy-dom
// The real view on the real worker: a call runs the action on the test host, as Mini would.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { applyMotion, clearGhosts } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({ host: null as unknown as TestHost, params: {} as unknown, copied: "", title: "" as string | undefined, refuse: false, sent: [] as unknown[], params$: (_p: unknown): void => {} }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse) throw new Error("Mini is not answering. Try again in a moment.");
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input, { actor: { kind: "app" as const, appId: "dev.mini.texttools" } })));
  };
  return { mini: { app: { id: "dev.mini.texttools" }, on: () => () => {}, call, typed: () => ({ call }), onViewParams: (fn: (p: unknown) => void) => { fn(h.params); h.params$ = fn; return () => {}; }, intents: { send: async (r: unknown) => { h.sent.push(r); return { ok: true, status: "opened" }; } }, ui: { toastError: () => {}, setTitle: (_: string, state?: string) => { h.title = state; } } } };
});
import { App } from "../src/App";

const root = document.createElement("div");
document.body.append(root);
const settle = async (ms = 20) => { for (let i = 0; i < 2; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const open = async (params: unknown = {}) => { h.params = params; await act(async () => { render(<App />, root); }); await settle(); };
const close = async () => { await act(async () => { render(null, root); }); };
beforeEach(() => {
  h.host = createTestHost({ manifest }); Object.assign(h, { params: {}, copied: "", refuse: false });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(close);

const nameOf = (e: Element) => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").trim();
const find = <T extends HTMLElement>(name: string): T => {
  const all = [...document.querySelectorAll<HTMLElement>("button, input, textarea")], hit = all.find((e) => nameOf(e) === name) ?? all.find((e) => nameOf(e).startsWith(name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${all.map(nameOf).join(" | ")}`);
  return hit as T;
};
const has = (name: string) => [...document.querySelectorAll("button")].some((e) => nameOf(e) === name);
const press = async (name: string) => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string) => { const e = find<HTMLTextAreaElement>(name); await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const result = () => find<HTMLTextAreaElement>("Result").value;
const page = () => document.body.textContent ?? "";
const pick = async (group: string, item: string) => { await press(group); await press(item); };

describe("texts from and for other apps", () => {
  it("takes a text that another app sends, and gives back the one that was here", async () => {
    await open({ intent: "share.text", from: "dev.mini.notes", data: { text: "b\na", title: "List" } });
    expect(find<HTMLTextAreaElement>("Your text").value).toBe("b\na");
    await pick("Lines", "Sort A to Z");
    await act(async () => h.params$({ intent: "share.text", from: "dev.mini.notes", data: { text: "another" } })); await settle();
    expect(find<HTMLTextAreaElement>("Your text").value).toBe("another"); expect(has("Take off Sort A to Z")).toBe(false);
    await press("Undo"); expect(result()).toBe("a\nb");
  });
  it("sends the result to the app the person picks, named by its first line", async () => {
    h.sent = [];
    await open(); await write("Your text", "b\na"); await pick("Lines", "Sort A to Z"); await press("Send to…");
    expect(h.sent).toEqual([{ intent: "share.text", choose: true, data: { text: "a\nb", title: "a" } }]);
  });
});

describe("changing a text", () => {
  it("offers an example the first time, which shows a result at once", async () => {
    await open();
    await press("Try an example");
    expect(result()).toMatch(/^Shopping for Saturday\n\nmilk/);
    expect(has("Take off Tidy spaces")).toBe(true);
    // The button is gone, and the keyboard is in the text it filled.
    expect(nameOf(document.activeElement as Element)).toBe("Your text");
  });
  it("stacks steps, follows the typing, and takes one off again with the focus kept", async () => {
    await open();
    await write("Your text", "b\na\nb");
    await pick("Lines", "Sort A to Z");
    await pick("Lines", "Remove repeated lines");
    expect(result()).toBe("a\nb");
    await write("Your text", "b\na\nb\nc");
    expect(result()).toBe("a\nb\nc");
    await press("Take off Sort A to Z");
    expect(result()).toBe("b\na\nc");
    await settle(30);
    expect(nameOf(document.activeElement as Element)).toBe("Take off Remove repeated lines");
    expect(h.title).toBe("4 words");
  });
  it("copies the result, makes it the text, and undoes that", async () => {
    await open({ text: "HELLO" });
    await pick("Letters", "lower case");
    await press("Copy");
    expect(h.copied).toBe("hello");
    expect(page()).toContain("Copied.");
    await press("Use as text");
    expect(find<HTMLTextAreaElement>("Your text").value).toBe("hello");
    expect(has("Take off lower case")).toBe(false);
    await press("Undo");
    expect(find<HTMLTextAreaElement>("Your text").value).toBe("HELLO");
    expect(result()).toBe("hello");
  });
  it("replaces words, saying how often they are there", async () => {
    await open({ text: "milk, Milk and silk" });
    await press("Find and replace");
    await write("Find", "milk");
    expect(page()).toContain("Found in 2 places");
    await write("Replace with", "tea");
    await press("Replace all");
    expect(result()).toBe("tea, tea and silk");
  });
  it("keeps only lines with some words", async () => {
    await open({ text: "red pen\nblue pen\nred cup" });
    await pick("Lines", "Only lines with…");
    await write("Words in the line", "red");
    expect(page()).toContain("2 lines would stay");
    await press("Keep these lines");
    expect(result()).toBe("red pen\nred cup");
  });
  it("changes the words of a step in its place, and gives the keyboard back to it", async () => {
    await open({ text: "red pen\nblue pen\nred cup" });
    await press("Find and replace"); await write("Find", "red"); await write("Replace with", "green"); await press("Replace all");
    await pick("Letters", "UPPER CASE");
    await press("Change Replace “red” with “green”");
    expect([find<HTMLInputElement>("Find").value, find<HTMLInputElement>("Replace with").value]).toEqual(["red", "green"]);
    // It looks in the text as the steps before this one left it.
    expect(page()).toContain("Found in 2 places");
    await write("Replace with", "pink"); await press("Replace all"); await settle(30);
    expect(result()).toBe("PINK PEN\nBLUE PEN\nPINK CUP");
    expect([...document.querySelectorAll(".steps > *")].map((e) => e.textContent)).toEqual(["Replace “red” with “pink”", "UPPER CASE"]);
    expect(nameOf(document.activeElement as Element)).toBe("Change Replace “red” with “pink”");
  });
  it("adds words to each line, and shows the first one while they are written", async () => {
    await open({ text: "milk\n\nbread" });
    await pick("Lines", "Add words to each line…"); expect(page()).toContain("Empty lines stay empty.");
    await write("Behind", ","); expect(page()).toContain("The first line becomes: milk,"); await write("In front", "* "); await press("Add to each line");
    expect(find<HTMLTextAreaElement>("Result").value).toBe("* milk,\n\n* bread,");
    await press("Change Add “* ” in front and “,” behind"); expect(find<HTMLInputElement>("Behind").value).toBe(","); await write("Behind", ""); await press("Add to each line");
    expect(find<HTMLTextAreaElement>("Result").value).toBe("* milk\n\n* bread");
  });
  it("says how many lines a step took out", async () => {
    await open({ text: "b\na\nb" });
    await pick("Lines", "Sort A to Z"); expect(page()).toContain("3 lines"); expect(page()).not.toContain("fewer");
    await pick("Lines", "Remove repeated lines"); expect(page()).toContain("2 lines, 1 fewer");
  });
  it("counts the part that is selected, and the whole again after", async () => {
    await open({ text: "one two three" });
    const box = find<HTMLTextAreaElement>("Your text"), pickPart = async (from: number, to: number) => { await act(async () => { box.focus(); box.setSelectionRange(from, to); document.dispatchEvent(new Event("selectionchange")); }); await settle(100); };
    await pickPart(0, 7); expect(page()).toContain("Selected: 2 words, 7 characters");
    await pickPart(3, 3); expect(page()).not.toContain("Selected"); expect(page()).toContain("3 words, under a minute to read");
  });
  it("shows what the steps changed, and gives back the later text that stood there", async () => {
    await open({ text: "tea  and milk" });
    await press("Compare"); await write("After", "something else"); await press("Change");
    await press("Find and replace"); await write("Find", "milk"); await write("Replace with", "cake"); await press("Replace all");
    await press("See what changed"); await settle(30);
    expect(find<HTMLTextAreaElement>("After").value).toBe("tea  and cake"); expect(page()).toContain("1 word added, 1 taken away");
    expect(document.activeElement?.textContent).toBe("Compare");
    await press("Undo"); expect(find<HTMLTextAreaElement>("After").value).toBe("something else");
  });
  it("says when a step changes nothing", async () => {
    await open({ text: "fine" });
    await pick("Tidy", "Tidy spaces");
    expect(page()).toContain("This changes nothing in your text");
  });
  it("reads a long text only when the typing stops", async () => {
    await open();
    await write("Your text", "word ".repeat(10_000));
    expect(h.title).toBeUndefined();
    await settle(250);
    expect(h.title).toBe("10,000 words");
  });
});

it("compares two texts with a sign and a word for each change", async () => {
  await open({ text: "tea and milk" });
  await press("Compare");
  await write("After", "tea and cake");
  expect(page()).toContain("1 word added, 1 taken away");
  expect(document.querySelector("ins")?.textContent).toBe("+added: cake");
  expect(document.querySelector("del")?.textContent).toBe("−taken away: milk");
  await press("Swap the texts");
  expect([find<HTMLTextAreaElement>("Before").value, find<HTMLTextAreaElement>("After").value]).toEqual(["tea and cake", "tea and milk"]);
  expect(document.querySelector("ins")?.textContent).toBe("+added: milk");
});

describe("choosing what to keep from two texts", () => {
  const compareThem = async () => { await open({ text: "Tea on Monday at the old house" }); await press("Compare"); await write("After", "Tea on Tuesday at the new house"); await press("Choose what to keep"); await settle(30); };
  const made = () => find<HTMLTextAreaElement>("New text").value;
  it("goes through the changes, one press each, with the keyboard kept in place", async () => {
    await compareThem();
    expect(page()).toContain("Change 1 of 2"); expect(page()).toContain("Press the words you want to keep"); expect(made()).toBe("Tea on Tuesday at the new house");
    expect(nameOf(document.activeElement as Element)).toBe("BeforeMonday");
    await press("BeforeMonday"); expect(made()).toBe("Tea on Monday at the new house"); expect(page()).toContain("Change 2 of 2");
    expect(document.activeElement?.className).toBe("side before");
    await press("Afternew"); expect(page()).toContain("All chosen");
    // A choice can be changed again, and then nothing moves on.
    await press("Change 1:"); expect(find("BeforeMonday").getAttribute("aria-pressed")).toBe("true");
    await press("AfterTuesday"); expect(page()).toContain("Change 1 of 2"); expect(made()).toBe("Tea on Tuesday at the new house");
    await press("Keep all from Before"); expect(made()).toBe("Tea on Monday at the old house");
  });
  it("keeps the choices while the person looks elsewhere or mends another part of a text", async () => {
    await compareThem(); await press("BeforeMonday");
    await press("Change"); await press("Compare"); expect(made()).toContain("Monday");
    await write("After", "Tea on Tuesday at the new house, then"); expect(made()).toBe("Tea on Monday at the new house, then");
    await press("Done"); expect(has("Next change")).toBe(false); expect(nameOf(document.activeElement as Element)).toBe("Choose what to keep");
    await press("Choose what to keep"); expect(page()).toContain("1 chosen, 2 to go"); expect(page()).toContain("Change 2 of 3");
  });
  it("copies the new text, sends it, and makes it the text with a way back", async () => {
    h.sent = []; await compareThem(); await press("BeforeMonday");
    await press("Copy"); expect(h.copied).toBe("Tea on Monday at the new house");
    await press("Send to…"); expect(h.sent).toEqual([{ intent: "share.text", choose: true, data: { text: "Tea on Monday at the new house", title: "Tea on Monday at the new house" } }]);
    await press("Use as text"); expect(find<HTMLTextAreaElement>("Your text").value).toBe("Tea on Monday at the new house");
    await press("Undo"); expect(made()).toBe("Tea on Monday at the new house"); expect(find<HTMLTextAreaElement>("Before").value).toBe("Tea on Monday at the old house");
  });
  it("starts again when the texts change places, and can take that back", async () => {
    await compareThem(); await press("BeforeMonday"); await press("Swap the texts");
    expect(page()).toContain("Press the words you want to keep"); expect(made()).toBe("Tea on Monday at the old house");
    await press("Undo"); expect(page()).toContain("1 chosen, 1 to go"); expect(made()).toBe("Tea on Monday at the new house");
  });
  it("is not offered while the texts are the same", async () => {
    await open({ text: "same" }); await press("Compare"); await write("After", "same"); expect(has("Choose what to keep")).toBe(false);
  });
});

describe("saved steps", () => {
  const menuOf = () => [...document.querySelectorAll('[role^="menuitem"]')].map((e) => e.querySelector(".t")?.textContent ?? e.textContent);
  const two = async () => { await pick("Lines", "Sort A to Z"); await pick("Lines", "Remove repeated lines"); };
  it("keeps steps under a name and runs them on another text", async () => {
    await open({ text: "b\na\nb" }); expect(has("Saved steps")).toBe(false);
    await two(); await press("Save these steps…");
    expect(find<HTMLInputElement>("Name").value).toBe("Sort A to Z, Remove repeated lines");
    await write("Name", "Guest list"); await press("Save"); await settle(30);
    expect(page()).toContain("Saved: Guest list."); expect(page()).toContain("Saved as “Guest list”"); expect(has("Save these steps…")).toBe(false);
    await close(); await open({ text: "d\nc\nd" });
    await press("Saved steps"); expect(menuOf()[0]).toContain("Guest list"); await press("Guest list"); expect(result()).toBe("c\nd");
  });
  it("takes the place of other steps with a way back, and takes a change of the steps", async () => {
    await open({ text: "b\na\nb" }); await two(); await press("Save these steps…"); await write("Name", "Guest list"); await press("Save"); await settle(30);
    await press("Take off Sort A to Z"); await press("Take off Remove"); await pick("Letters", "UPPER CASE");
    await press("Saved steps"); await press("Guest list"); expect(result()).toBe("a\nb");
    await press("Undo"); expect(result()).toBe("B\nA\nB");
    await press("Saved steps"); await press("Guest list"); await pick("Letters", "UPPER CASE"); await press("Save to “Guest list”"); await settle(30);
    expect(page()).toContain("“Guest list” has these steps now."); expect([...h.host.kv.values()]).toMatchObject([{ name: "Guest list", steps: [{ do: "sort" }, { do: "unique" }, { do: "upper" }] }]);
  });
  it("offers no old name for steps that were put together anew", async () => {
    await open({ text: "b" }); await two(); await press("Save these steps…"); await write("Name", "Guest list"); await press("Save"); await settle(30);
    await press("Take off Sort A to Z"); expect(has("Save to “Guest list”")).toBe(true); await press("Take off Remove"); await pick("Letters", "UPPER CASE");
    expect(has("Save to “Guest list”")).toBe(false); expect(has("Save these steps…")).toBe(true);
  });
  it("renames, refuses a name that is taken, deletes and brings back", async () => {
    for (const [id, name] of [["aaaa1", "One"], ["aaaa2", "Two"]]) h.host.kv.set(`set:${id}`, { v: 1, id, name, steps: [{ do: "sort" }], at: 1 });
    await open({ text: "b\na" }); await press("Saved steps"); await press("Rename or delete…");
    await press("Rename One"); await write("Name", "two"); await press("Rename"); expect(page()).toContain("You already have steps called “Two”.");
    await write("Name", "First"); await press("Rename"); await settle(30); expect(has("Rename First")).toBe(true);
    await press("Delete Two"); await settle(30); expect(has("Rename Two")).toBe(false);
    await press("Undo"); await settle(30); expect(has("Rename Two")).toBe(true);
    await press("First"); expect(result()).toBe("a\nb");
  });
  it("opens with the steps the command bar named", async () => {
    h.host.kv.set("set:aaaa1", { v: 1, id: "aaaa1", name: "One", steps: [{ do: "sort" }], at: 1 });
    await open({ set: "aaaa1" }); await settle(30); expect(has("Take off Sort A to Z")).toBe(true);
    await act(async () => h.params$({ set: "gone" })); await settle(30); expect(page()).toContain("Those steps are not saved any more.");
  });
});

describe("keeping the text", () => {
  it("is off: nothing is there the next time, and nothing is stored", async () => {
    await open(); await write("Your text", "secret"); await settle(350); await close(); await open();
    expect(find<HTMLTextAreaElement>("Your text").value).toBe("");
    expect(h.host.kv.size).toBe(0);
  });
  it("brings the text and its steps back once turned on, and deletes them once turned off", async () => {
    await open(); await write("Your text", "B");
    await press("More"); await press("Keep my text here");
    await pick("Letters", "lower case"); await settle(350); await close(); await open();
    expect([find<HTMLTextAreaElement>("Your text").value, result()]).toEqual(["B", "b"]);
    await press("More"); await press("Keep my text here");
    expect(h.host.kv.size).toBe(0);
  });
  it("keeps the last words typed when the window closes at once", async () => {
    await open(); await press("More"); await press("Keep my text here");
    await write("Your text", "the last words"); window.dispatchEvent(new Event("pagehide")); await settle();
    expect(h.host.kv.get("kept")).toMatchObject({ text: "the last words" });
    await write("Your text", "the very last words"); await close(); await settle();
    expect(h.host.kv.get("kept")).toMatchObject({ text: "the very last words" });
  });
  it("gives way to a text that was sent here, and can be brought back", async () => {
    h.host.kv.set("kept", { v: 1, text: "old", steps: [{ do: "upper" }] });
    await open({ text: "new" });
    expect(find<HTMLTextAreaElement>("Your text").value).toBe("new");
    expect(result()).toBe("");
    await press("Undo");
    expect([find<HTMLTextAreaElement>("Your text").value, result()]).toEqual(["old", "OLD"]);
  });
  it("still works and says so when Mini does not answer", async () => {
    h.refuse = true;
    await open(); await write("Your text", "a");
    expect(page()).toContain("Mini is not answering");
    await pick("Letters", "UPPER CASE");
    expect(result()).toBe("A");
  });
});

it("clears both texts and brings them back", async () => {
  await open({ text: "one" });
  await press("More"); await press("Clear the text");
  expect(find<HTMLTextAreaElement>("Your text").value).toBe("");
  await press("Undo");
  expect(find<HTMLTextAreaElement>("Your text").value).toBe("one");
});

/** What starts to move, in order: "comes", "goes", "slides" or "rolls" and its words. Things are laid out by their place in the document. */
function watchMoves(): string[] {
  const seen: string[] = [], place = (el: Element) => [...document.querySelectorAll("*")].filter((n) => !n.closest("[data-exit]")).indexOf(el);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const top = place(this); return { x: 0, y: top, left: 0, top, right: 100, bottom: top + 5, width: 100, height: 5, toJSON: () => ({}) } as DOMRect; });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const from = String(frames[0]?.transform ?? ""), words = (this.textContent ?? "").replace(/\u00a0/g, " ").trim();
    seen.push(`${this.closest("[data-exit]") ? "goes" : /translateY\(-?(?:0\.6em|12px)/.test(from) ? "rolls" : from.startsWith("translate(") ? "slides" : from.startsWith("scale(1.") ? "pops" : "comes"} ${words}`.trim());
    return { cancel() {}, finish() {}, effect: null } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  vi.stubGlobal("innerHeight", 5000);
  return seen;
}
/** Nobody pressed anything lately: the last thing was a letter typed. */
const typedLast = () => { const box = document.createElement("input"); document.body.append(box); box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); box.remove(); };
const stopWatching = () => { clearGhosts(); applyMotion("system"); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; };

describe("what moves", () => {
  afterEach(stopWatching);
  it("a step comes and goes, the boxes make room, and the other view settles", async () => {
    await open({ text: "b\na\nb" }); applyMotion("full"); const seen = watchMoves();
    await pick("Letters", "UPPER CASE"); expect(seen).toContain("comes UPPER CASE"); expect(seen).toContainEqual(expect.stringMatching(/^slides Your text/));
    await pick("Lines", "Remove repeated lines"); seen.length = 0; await press("Take off UPPER CASE");
    expect(seen).toContain("goes UPPER CASE"); expect(seen.some((s) => s.startsWith("goes Remove"))).toBe(false);
    seen.length = 0; await press("Compare"); expect(seen).toContainEqual(expect.stringMatching(/^comes What changed/));
    seen.length = 0; typedLast(); await write("Before", "one"); expect(seen).toEqual([]);
    applyMotion("off"); await press("Change"); await press("Take off Remove repeated lines"); expect(seen).toEqual([]);
  });
});

it("keeps the menu beside Change and Compare when larger text puts them under the title", async () => {
  await open();
  const both = find("More").parentElement;
  expect(both?.className).toBe("head-do"); expect(both?.contains(find("Compare"))).toBe(true);
});
