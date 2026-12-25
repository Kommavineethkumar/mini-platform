// @vitest-environment happy-dom
// Long real-world content (a path with no spaces, a three-button question with wordy labels, a long failure message)
// must stay inside its box. The rules live in tokens.css and flow.css; this pins them, since happy-dom does no layout.
// The same content is looked at in a real browser by tools/content-shots.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MenuItem, Table, ToastStack, clampedTitle, longTip, plainLabel } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const tokens = readFileSync("src/tokens.css", "utf8");
const flow = readFileSync("src/flow.css", "utf8");
/** The declarations of the first rule whose selector list contains `sel`. */
const rule = (css: string, sel: string): string => {
  const at = css.indexOf(sel);
  if (at < 0) return "";
  const open = css.indexOf("{", at);
  return css.slice(open + 1, css.indexOf("}", open));
};

describe("long words wrap inside overlays and state panels", () => {
  it("dialog and sheet titles, subtitles and bodies break an unbroken word", () => {
    expect(rule(tokens, ".mini-dialog :is(.dh .tt, .dh .st, .db), .mini-sheet :is(.dh .tt, .dh .st, .db)")).toContain("overflow-wrap: break-word");
  });
  it("an empty state never grows wider than its box, and its title and line wrap", () => {
    expect(rule(tokens, ".mini-empty {")).toContain("max-width: 100%");
    expect(rule(tokens, ".mini-empty .et")).toContain("overflow-wrap: break-word");
    expect(rule(tokens, ".mini-empty .es")).toContain("overflow-wrap: break-word");
    expect(rule(tokens, ".mini-empty .es")).toContain("min(340px, 100%)");
    expect(rule(tokens, ".mini-empty .ea")).toContain("flex-wrap: wrap");
  });
  it("the loading panel's title and line wrap too", () => {
    expect(rule(flow, ".flow-state-load :is(.et, .es)")).toContain("overflow-wrap: break-word");
    expect(rule(flow, ".flow-state .mini-empty")).toContain("min(380px, 100%)");
  });
});

describe("a wordy button label wraps instead of pushing buttons out of view", () => {
  const sel = ":is(.mini-dialog .df, .mini-sheet .df, .mini-empty .ea, .mini-toast .ta, .mini-fail-acts) > .btn";
  it("covers dialog and sheet footers, empty-state actions, toast actions and failure-card actions", () => {
    const r = rule(tokens, sel);
    expect(r).toContain("max-width: 100%");
    expect(r).toContain("white-space: normal");
    expect(r).toContain("overflow-wrap: break-word");
  });
  it("comes after the base .btn rule, which says nowrap", () => {
    expect(tokens.indexOf(sel)).toBeGreaterThan(tokens.indexOf(".btn{"));
  });
  it("toast actions wrap onto a second row instead of leaving the toast", () => {
    expect(rule(tokens, ".mini-toast .ta {")).toContain("flex-wrap: wrap");
  });
});

describe("toast text", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("clamps with an ellipsis even when it is one unbroken word", () => {
    const r = rule(tokens, ".mini-toast .tt {");
    expect(r).toContain("-webkit-line-clamp");
    expect(r).toContain("overflow-wrap: break-word");
  });
  it("carries the whole message as a tooltip when it is long, and none when it is short", () => {
    const long = "Could not save the quarterly planning document because the disk is full. Free some space, then try again.";
    expect(clampedTitle({ text: "Saved" })).toBeUndefined();
    expect(clampedTitle({ text: long, sub: "Nothing was lost" })).toBe(`${long}\nNothing was lost`);
    expect(clampedTitle({ text: <b>rich</b> })).toBeUndefined();
    act(() => { render(<ToastStack items={[{ id: 1, text: long }, { id: 2, text: "Saved" }]} onDismiss={() => {}} />, root); });
    const tt = [...root.querySelectorAll<HTMLElement>(".mini-toast .tt")];
    expect(tt.map((el) => el.getAttribute("title"))).toEqual([null, long]);
  });
});

describe("menu rows", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("gives a tooltip only to names long enough to be cut", () => {
    expect(longTip("Notes")).toBeUndefined();
    expect(longTip(undefined)).toBeUndefined();
    expect(longTip("x".repeat(24))).toBe("x".repeat(24));
    expect(longTip("x".repeat(30), 40)).toBeUndefined();
  });
  it("reads plain labels and nothing richer", () => {
    expect(plainLabel("Open")).toBe("Open");
    expect(plainLabel(["Move to ", 3])).toBe("Move to 3");
    expect(plainLabel(<b>x</b>)).toBeUndefined();
    expect(plainLabel(["a", <b>x</b>])).toBeUndefined();
  });
  it("a long label carries itself as a tooltip, so two names that differ at the end can be told apart; a short one has none", () => {
    const a = "Customer Research Interviews Synthesis and Recommendations 2026 Q1 — Final v1";
    act(() => { render(<div><MenuItem>{a}</MenuItem><MenuItem>Rename</MenuItem><MenuItem><b>{a}</b></MenuItem></div>, root); });
    const names = [...root.querySelectorAll<HTMLElement>(".mi .t")];
    const tips = () => { for (const el of names) el.dispatchEvent(new Event("pointerover", { bubbles: true })); return names.map((el) => el.getAttribute("title")); };
    expect(tips()).toEqual([null, null, null]); // it fits: a tooltip would only cover the row below
    for (const el of names) { Object.defineProperty(el, "clientWidth", { value: 100 }); Object.defineProperty(el, "scrollWidth", { value: 300 }); }
    expect(tips()).toEqual([a, null, null]);
  });
});

describe("a table wider than its place", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
  const table = <Table rows={[{ n: "Agent" }]} columns={[{ key: "n", title: "App", render: (r: { n: string }) => r.n }]} />;

  it("scrolls sideways in its own box", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(378);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(820);
    act(() => { render(table, root); });
    expect(present(root.querySelector(".tbl-fit")).hasAttribute("data-wide")).toBe(true);
    const css = readFileSync("src/tokens.css", "utf8");
    expect(css).toMatch(/\.tbl-fit\[data-wide\]\{[^}]*overflow-x:auto/);
  });
  it("fades the side where columns continue past the box", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(378);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(820);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(820);
    act(() => { render(table, root); });
    expect(present(root.querySelector<HTMLElement>(".tbl-fit")).dataset.moreX).toBe("end");
    const css = readFileSync("src/tokens.css", "utf8");
    expect(css).toMatch(/\.tbl-fit\[data-more-x="end"\]\{[^}]*mask-image/);
    expect(css).toMatch(/\[data-contrast="more"\] \.tbl-fit\[data-more-x\]\{[^}]*mask-image:none/);
  });
  it("has no box of its own while it fits, so its header still sticks to the page", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(820);
    act(() => { render(table, root); });
    expect(present(root.querySelector(".tbl-fit")).hasAttribute("data-wide")).toBe(false);
    expect(readFileSync("src/tokens.css", "utf8")).toMatch(/\.tbl-fit\{display:contents\}/);
  });
});

describe("a fanned-out toast stack", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });
  const toasts = (ids: number[]) => ids.map((id) => ({ id, text: `Toast ${id}` }));
  const show = (ids: number[]) => act(() => { render(<ToastStack items={toasts(ids)} onDismiss={() => {}} />, root); });
  const stack = () => present(root.querySelector<HTMLElement>(".mini-toasts"));

  it("folds back when a toast goes and neither the pointer nor the focus is in the stack", () => {
    show([1, 2, 3]);
    act(() => { stack().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(stack().classList.contains("open")).toBe(true);
    show([1, 2]); // the focused toast was removed: no focusout arrives
    expect(stack().classList.contains("open")).toBe(false);
  });
  it("stays open while the focus is still in it", () => {
    show([1, 2, 3]);
    act(() => { present(root.querySelector<HTMLElement>(".mini-toast")).focus(); });
    expect(stack().classList.contains("open")).toBe(true);
    show([2, 3, 4]);
    if (stack().contains(document.activeElement)) expect(stack().classList.contains("open")).toBe(true);
  });
});
