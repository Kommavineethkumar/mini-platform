// @vitest-environment happy-dom
// What the app changed from the sketch (Trail, Labs; docs/design/trail.md): a review session that began on a board sketch and
// now keeps the app made from it shows, under "The app" / "The sketch", one plain line on how the two differ, and a quiet mark in
// words on each part that differs: on the app's side the sketch's words for a renamed part and "Not in the sketch" for a new
// one; on the sketch's side "Not in the app yet" and the app's words for a renamed one. Screen readers hear each mark right
// after the part. No sketch, or the lab off: nothing new. Pressing a part still starts a card about it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ settings: { labsTrail: true } as Record<string, unknown>, listeners: new Set<(s: unknown) => void>() }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      get settings() { return fx.settings; },
      on: (ev: string, cb: (s: unknown) => void) => { if (ev === "settings") fx.listeners.add(cb); return () => { fx.listeners.delete(cb); }; },
    },
  };
});
import { SKETCH_ID, type CardAbout, type ScreenWords } from "../src/model";
import { PEEK_SIDES, ScreenPeek } from "../src/ScreenPeek";
import { COMPARE_EMPTY, compareSummary, markNote, markState, markText, peekCompare } from "../src/peekCompare";
import { markLooked } from "../src/peekSince";

const SKETCH: ScreenWords = [
  { k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Log in" }, { k: "button", t: "Add" }, { k: "field", t: "Due date" },
];
const APP: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Sign in" }, { k: "button", t: "Add" }, { k: "button", t: "Share" }];
const sketchRow = (screen: ScreenWords = SKETCH) => ({ id: SKETCH_ID, value: { t: "sketch", from: "canvas", title: "Tally idea", screen, at: 1 } });
const appRow = (screen: ScreenWords = APP) => ({ id: "o:builder", value: { t: "outline", app: "builder", outline: { title: "Tally", groups: [] }, at: 2, screen } });

describe("peekCompare: the words", () => {
  it("marks each side's parts that differ, in their own order, and nothing on the parts that are the same", () => {
    const c = peekCompare(SKETCH, APP);
    expect(c?.app.map((m) => (m ? markText(m) : null))).toEqual([null, null, "Sketch: Log in", null, "Not in the sketch"]);
    expect(c?.sketch.map((m) => (m ? markText(m) : null))).toEqual([null, null, "App: Sign in", null, "Not in the app yet"]);
    expect(c?.summary).toBe("The app keeps 4 of 5 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch.");
  });

  it("says it in one plain sentence for every case", () => {
    const s = (sketched: number, same: number, renamed: number, added: number) => compareSummary({ sketched, same, renamed, added });
    expect(s(6, 3, 1, 1)).toBe("The app keeps 4 of 6 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch.");
    expect(s(6, 6, 0, 0)).toBe("The app keeps all 6 sketched parts.");
    expect(s(3, 1, 2, 2)).toBe("The app keeps all 3 sketched parts, 2 with other words, and adds 2 parts that aren't in the sketch.");
    expect(s(3, 0, 0, 0)).toBe("The app doesn't have any of the 3 sketched parts yet.");
    expect(s(1, 1, 0, 0)).toBe("The app keeps the sketched part.");
    expect(s(1, 0, 1, 0)).toBe("The app keeps the sketched part, with other words.");
    expect(s(1, 0, 0, 3)).toBe("The app doesn't have the sketched part yet, and adds 3 parts that aren't in the sketch.");
  });

  it("reads each mark out in words", () => {
    expect(markNote({ kind: "sketch", words: "Log in" })).toBe(", in the sketch: Log in");
    expect(markNote({ kind: "app", words: "Sign in" })).toBe(", in the app: Sign in");
    expect(markNote({ kind: "added" })).toBe(", not in the sketch");
    expect(markNote({ kind: "missing" })).toBe(", not in the app yet");
  });

  it("a screen that does not read compares as nothing", () => {
    expect(peekCompare([], APP)).toBeNull();
    expect(peekCompare(SKETCH, [{ k: "image", t: "Logo" }] as unknown as ScreenWords)).toBeNull();
  });
});

describe("the peek with both the app and the sketch", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); fx.settings = { labsTrail: true }; });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); });
  const show = async (entries: { id: string; value: unknown }[], onPart?: (a: CardAbout) => void) => {
    await act(() => { render(<ScreenPeek session="s1" kind="review" entries={entries} onPart={onPart} />, root); });
  };
  const side = (label: string) => [...root.querySelectorAll<HTMLElement>(".screen-peek-side [role=radio], .screen-peek-side button")].find((b) => b.textContent?.trim() === label);
  const marks = () => [...root.querySelectorAll<HTMLElement>(".screen-peek-part")].map((p) => p.querySelector(".screen-peek-vs")?.textContent ?? null);
  const summary = () => root.querySelector(".screen-peek-compare-summary")?.textContent ?? null;

  it("shows the line under the control and the app's marks, then the sketch's, in words a screen reader hears in order", async () => {
    await show([sketchRow(), appRow()]);
    const head = root.querySelector(".screen-peek-side");
    expect(head?.nextElementSibling?.className).toBe("screen-peek-compare");
    expect(summary()).toBe("The app keeps 4 of 5 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch.");
    expect(marks()).toEqual([null, null, "Sketch: Log in", null, "Not in the sketch"]);
    const renamed = root.querySelectorAll<HTMLElement>(".screen-peek-part")[2];
    // Words, not colour: the visible mark is hidden from screen readers only because the same words follow it, read in order.
    expect(renamed?.querySelector(".screen-peek-vs")?.getAttribute("aria-hidden")).toBe("true");
    expect(renamed?.textContent).toBe("Button: Sign inSketch: Log in, in the sketch: Log in");

    await act(() => { side(PEEK_SIDES.sketch)?.click(); });
    expect(summary()).toBe("The app keeps 4 of 5 sketched parts, 1 with other words, and adds 1 part that isn't in the sketch.");
    expect(marks()).toEqual([null, null, "App: Sign in", null, "Not in the app yet"]);
  });

  it("identifies both saved inputs when the title is the same", async () => {
    const row = sketchRow();
    await show([{ ...row, value: { ...row.value, title: "Tally" } }, appRow()]);
    const figure = root.querySelector("figure.screen-peek-card");
    const context = root.querySelector(".screen-peek-compare-source");
    expect(figure?.getAttribute("aria-label")).toBe("Last shared app screen: Tally");
    expect(context?.textContent).toBe("Compares the last screen Builder shared with the board sketch saved in this session.");
    expect(context?.id).toBeTruthy();
    expect(figure?.getAttribute("aria-describedby")).toBe(context?.id);
    await act(() => { side(PEEK_SIDES.sketch)?.click(); });
    expect(figure?.getAttribute("aria-label")).toBe("Saved board sketch: Tally");
    expect(figure?.getAttribute("aria-describedby")).toBe(context?.id);
  });

  it("pressing a part still starts a card about it, and its name says the mark", async () => {
    const pressed: CardAbout[] = [];
    await show([sketchRow(), appRow()], (a) => pressed.push(a));
    const b = root.querySelectorAll<HTMLButtonElement>(".screen-peek-press")[2];
    expect(b?.getAttribute("aria-label")).toBe("Write a card about the button “Sign in”, in the sketch: Log in");
    await act(() => { b?.click(); });
    expect(pressed).toEqual([{ k: "button", t: "Sign in" }]);
    await act(() => { side(PEEK_SIDES.sketch)?.click(); });
    const missing = root.querySelectorAll<HTMLButtonElement>(".screen-peek-press")[4];
    expect(missing?.getAttribute("aria-label")).toBe("Write a card about the field “Due date”, not in the app yet");
  });

  it("a part new since this person looked shows that one mark, not two; once seen, the sketch's mark shows", async () => {
    markLooked("s1", APP.slice(0, 4));
    await show([sketchRow(), appRow()]);
    const share = () => root.querySelectorAll<HTMLElement>(".screen-peek-part")[4];
    expect(share()?.querySelector(".screen-peek-new")?.textContent).toBe("New");
    expect(share()?.querySelector(".screen-peek-vs")).toBeNull();
    await act(() => { root.querySelector<HTMLButtonElement>(".screen-peek-seen")?.click(); });
    expect(share()?.querySelector(".screen-peek-new")).toBeNull();
    expect(share()?.querySelector(".screen-peek-vs")?.textContent).toBe("Not in the sketch");
  });

  it("a sketch and an app that agree say so, with no marks", async () => {
    await show([sketchRow(APP), appRow()]);
    expect(summary()).toBe("The app keeps all 5 sketched parts.");
    expect(marks()).toEqual([null, null, null, null, null]);
  });

  it("each mark carries its state for the shape beside the words, and its whole words in its title", async () => {
    await show([sketchRow(), appRow()]);
    const vs = [...root.querySelectorAll<HTMLElement>(".screen-peek-vs")];
    expect(vs.map((m) => m.dataset.state)).toEqual(["renamed", "added"]);
    expect(vs.map((m) => m.title)).toEqual(["Sketch: Log in", "Not in the sketch"]);
    expect(markState({ kind: "app", words: "Sign in" })).toBe("renamed");
    expect(markState({ kind: "missing" })).toBe("missing");
  });

  it("a sketch with no parts with words: one calm sentence where the line would be, and no marks", async () => {
    await show([sketchRow([{ k: "button", t: "+" }, { k: "button", t: "…" }]), appRow()]);
    const said = root.querySelector(".screen-peek-compare-empty");
    expect(said?.textContent).toBe(COMPARE_EMPTY);
    expect(COMPARE_EMPTY).toBe("There are no parts with words to compare in the sketch or the app.");
    expect(summary()).toBeNull();
    expect(root.querySelector(".screen-peek-vs")).toBeNull();
  });

  it("no sketch, only a sketch, or the lab off: nothing new", async () => {
    await show([appRow()]);
    await act(() => { root.querySelector<HTMLButtonElement>(".screen-peek-toggle")?.click(); });
    expect(summary()).toBeNull();
    expect(root.querySelector(".screen-peek-vs")).toBeNull();
    await act(() => render(null, root));
    await show([sketchRow()]);
    expect(summary()).toBeNull();
    expect(root.querySelector(".screen-peek-vs")).toBeNull();
    await act(() => render(null, root));
    fx.settings = { labsTrail: false };
    await show([sketchRow(), appRow()]);
    expect(root.querySelector(".screen-peek")).toBeNull();
  });
});
