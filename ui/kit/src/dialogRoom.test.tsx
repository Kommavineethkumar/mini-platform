// @vitest-environment happy-dom
// A dialog that takes another size, or goes on to its next step, after a press: its ground and foot travel, the step settles.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyMotion, Dialog, markActed } from "./index";

interface Played { el: HTMLElement; frames: Keyframe[]; onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void }
let played: Played[] = [];
let resized: (() => void)[] = [];
let tall = 0;
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const ground = () => document.querySelector<HTMLElement>("[data-dialog-ground]");
const show = (title: string | null, h = 0, still = false) => { tall = h; act(() => render(title && <Dialog title={title} still={still} footer={<button type="button">Close</button>}><p>{title}</p></Dialog>, root)); act(() => { for (const f of resized) f(); }); };
const moves = () => played.map((p) => [p.el === ground() ? "ground" : p.el.className.split(" ")[0], p.frames[0]?.transform, p.frames[0]?.opacity]);

beforeEach(() => {
  played = []; resized = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const a: Played = { el: this, frames, onfinish: null, oncancel: null, cancel: () => a.oncancel?.() };
    played.push(a);
    return a;
  };
  vi.stubGlobal("ResizeObserver", class { constructor(private f: () => void) {} observe(el: Element) { if (el.classList.contains("mini-dialog")) resized.push(this.f); } disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("mini-dialog") ? tall : 0; });
  root = document.body.appendChild(document.createElement("div"));
  applyMotion("full");
  const box = root.appendChild(document.createElement("input"));
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete proto.animate; applyMotion("system"); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("grows from the size it had with its foot on the edge, and takes its ground back", () => {
  show("Goals", 200);
  expect(played).toEqual([]);
  markActed(); show("Goals", 250);
  expect(moves()).toEqual([["ground", "scaleY(0.8)", undefined], ["df", "translateY(-50px)", undefined]]);
  expect([ground()?.childElementCount, ground()?.getAttribute("role"), ground()?.getAttribute("aria-modal"), ground()?.getAttribute("aria-hidden")]).toEqual([0, null, null, "true"]);
  expect(dialog()?.hasAttribute("data-ground-lent")).toBe(true);
  played[0]?.onfinish?.();
  expect([ground(), dialog()?.hasAttribute("data-ground-lent")]).toEqual([null, false]);
});

it("from far away it starts no further than its corners bear", () => {
  show("Goals", 100); markActed(); show("Goals", 400);
  expect(moves()).toEqual([["ground", "scaleY(0.65)", undefined], ["df", "translateY(-140px)", undefined]]);
});

it("another step settles into place and starts at its top", () => {
  show("Goals", 200);
  const body = document.querySelector<HTMLElement>(".mini-dialog > .db");
  if (!body) throw new Error("no body");
  body.scrollTop = 80;
  markActed(); show("A new goal", 200);
  expect(moves()).toEqual([["db", "scale(0.985)", 0]]);
  expect(body.scrollTop).toBe(0);
});

it("is simply there when nobody pressed, with less motion, and where it says so", () => {
  show("Goals", 200); show("A new goal", 300);
  expect(played).toEqual([]);
  markActed(); show(null); show("Allow this?", 200, true); played = [];
  markActed(); show("Allow this?", 300, true);
  expect(played).toEqual([]);
  show(null);
  applyMotion("reduced"); show("Goals", 200); played = [];
  markActed(); show("A new goal", 300);
  expect(moves()).toEqual([["db", undefined, 0.35]]);
  expect(ground()).toBeNull();
});

it("closed on its way, it leaves nothing", () => {
  show("Goals", 200); markActed(); show("Goals", 260);
  expect(ground()).not.toBeNull();
  show(null);
  expect(ground()).toBeNull();
});

/** A flow whose steps are dialogs of their own. */
const One = () => <Dialog title="Words" width={620}><p>One</p></Dialog>;
const Two = ({ alert }: { alert?: boolean }) => <Dialog title="Add a word" width={520} alert={alert}><p>Two</p></Dialog>;
const came = () => [...document.querySelectorAll(".mini-dialog:not([data-dialog-ground]), .mini-scrim")].map((el) => [el.classList[0], el.hasAttribute("data-exit"), el.hasAttribute("data-goes-on")]);

it("a dialog that takes the place of another goes on from it, with the same backdrop", () => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.textContent?.includes("Two") ? 250 : 200; });
  act(() => render(<One />, root));
  expect(came()).toEqual([["mini-scrim", false, false], ["mini-dialog", false, false]]);
  played = []; markActed(); act(() => render(<Two />, root));
  expect(came()).toEqual([["mini-scrim", false, true], ["mini-dialog", false, true]]);
  expect(moves()).toEqual([["db", "scale(0.985)", 0], ["ground", "scaleY(0.8)", undefined]]);
  expect(dialog()?.textContent).toContain("Two");
});

it("nobody pressed: it is simply there; a question, and one that opens later, come in as ever", async () => {
  tall = 200; act(() => render(<One />, root)); played = [];
  act(() => render(<Two />, root));
  expect([came().every(([, gone, on]) => !gone && on), played]).toEqual([true, []]);
  act(() => render(<One />, root)); markActed(); act(() => render(<Two alert />, root));
  expect(document.querySelector('[role="alertdialog"]')?.hasAttribute("data-goes-on")).toBe(false);
  act(() => render(null, root)); await Promise.resolve(); act(() => render(<One />, root));
  expect(dialog()?.hasAttribute("data-goes-on")).toBe(false);
});

it("a button pushed aside by a longer word slides there; the one that says it does not", () => {
  const width = (el: HTMLElement) => (el.tagName === "BUTTON" ? (el.textContent ?? "").length * 10 : 0);
  let foot: (() => void) | undefined;
  vi.stubGlobal("ResizeObserver", class { constructor(private f: () => void) {} observe(el: Element) { if (el.closest(".df")) foot = this.f; } disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return width(this); });
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { let x = 500; for (let el: Element | null = this; el; el = el.nextElementSibling) x -= width(el as HTMLElement); return x; });
  const save = (busy: boolean) => { act(() => render(<Dialog title="A goal" footer={<><button type="button">Cancel</button><button type="button">{busy ? "Saving…" : "Save"}</button></>}><p>It</p></Dialog>, root)); act(() => foot?.()); };
  save(false); played = [];
  save(true); save(false);
  expect(played).toEqual([]);
  markActed(); save(true);
  expect(played.map((p) => [p.el.textContent, p.frames[0]?.transform])).toEqual([["Cancel", "translateX(30px)"]]);
});
