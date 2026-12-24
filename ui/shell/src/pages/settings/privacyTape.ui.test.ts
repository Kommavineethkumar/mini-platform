// @vitest-environment happy-dom
// Settings, Privacy and data: the desk tape (labs.tape) shows only with the lab on; Forget this hour clears the last hour at
// once, and Forget the tape asks first, then deletes the tape on this device.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { TapeSection } from "./PrivacyTape";
import { labTape } from "../../state/labs";
import { TAPE_KEY } from "../../state/deskTape";
import { __resetTapeForTests } from "../../state/deskTapeStore";

let root: HTMLElement;
const now = Date.now();
const m = (id: string, at: number) => ({ id, at, until: at, mode: 1, weights: [1], workspace: "", panes: [{ col: 0, appId: "notes", viewId: "main", app: "Notes" }] });
const seed = () => localStorage.setItem(TAPE_KEY, JSON.stringify({ moments: [m("old", now - 3 * 86_400_000), m("new", now - 60_000)] }));
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);
const ids = () => (JSON.parse(localStorage.getItem(TAPE_KEY) ?? '{"moments":[]}').moments as { id: string }[]).map((x) => x.id);

beforeEach(() => { localStorage.clear(); __resetTapeForTests(); root = document.createElement("div"); document.body.appendChild(root); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); });
afterEach(() => { act(() => render(null, root)); root.remove(); labTape.value = false; __resetTapeForTests(); vi.unstubAllGlobals(); });

it("is not shown with the lab off when no film is kept", () => {
  act(() => render(h(TapeSection, {}), root));
  expect(root.textContent).toBe("");
});

it("with the lab off, says a film from before is kept and forgets it after a confirm", () => {
  seed();
  act(() => render(h(TapeSection, {}), root));
  expect(root.textContent).toContain("What was kept before stays");
  expect(root.textContent).toContain("2 moments kept");
  expect(button("Delete the last hour")).toBeUndefined(); // the lab is off: only forgetting it all is offered
  expect(ids()).toEqual(["old", "new"]); // looking at it changes nothing
  act(() => button("Delete the desk history")?.click());
  expect(ids()).toEqual(["old", "new"]);
  act(() => button("Delete")?.click());
  expect(localStorage.getItem(TAPE_KEY)).toBeNull();
  expect(root.textContent).toBe(""); // nothing left to forget, so the section goes
});

it("with the lab on, forgets the last hour, then the whole tape after a confirm", () => {
  seed();
  labTape.value = true;
  act(() => render(h(TapeSection, {}), root));
  expect(root.textContent).toContain("Desk history");
  expect(root.textContent).toContain("2 moments kept.");
  act(() => button("Delete the last hour")!.click());
  expect(ids()).toEqual(["old"]);
  expect(root.textContent).toContain("1 moment kept.");
  act(() => button("Delete the desk history")!.click());
  expect(ids()).toEqual(["old"]); // nothing is deleted before the confirm
  act(() => button("Delete")!.click());
  expect(localStorage.getItem(TAPE_KEY)).toBeNull();
  expect(root.textContent).toContain("Nothing is kept yet.");
  expect(button("Delete the desk history")!.disabled).toBe(true);
});
