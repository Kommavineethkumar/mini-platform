// @vitest-environment happy-dom
// What a vibe check found: the word first, what is not kept with the app's own words, and the rest behind a press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { VibeLines } from "./vibeLines";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));
const text = () => root.textContent ?? "";
const style = { id: "house", name: "House" };

it("says what is not kept, where, and what is not sure, in that order", () => {
  act(() => render(<VibeLines by="Taste bot checked it." result={{ verdict: "look", style, items: [
    { rule: "One main button", state: "ok", by: "measured" }, { rule: "Dates like 24 Dec", state: "unsure", why: "There is no date.", by: "model" }, { rule: "Say technician", state: "off", why: "It says user.", where: "Add a user", by: "model" }] }} />, root));
  expect(root.querySelector(".mini-vibe-head")?.textContent).toBe("Worth a look1 to look at, 1 not sure");
  expect([...root.querySelectorAll(".mini-vibe > .mini-vibe-lines > li")].map((l) => l.textContent)).toEqual(["Not kept: Say technicianIt says user. Add a user", "Not sure: Dates like 24 DecThere is no date."]);
  expect(text()).toContain("Taste bot checked it."); expect(text()).toContain("1 kept");
});

it("a check that did not happen says why and never looks clear", () => {
  act(() => render(<VibeLines result={{ verdict: "unchecked", style, items: [], reason: "Your model is not set up yet." }} />, root));
  expect(text()).toBe("Not checkedYour model is not set up yet.");
  expect(root.querySelector("[data-verdict=clear]")).toBeNull();
});

it("shows words of an app as words, never as a page", () => {
  act(() => render(<VibeLines result={{ verdict: "look", style, items: [{ rule: "Plain", state: "off", where: "<img src=x onerror=alert(1)>", by: "model" }] }} />, root));
  expect(root.querySelector("img")).toBeNull(); expect(text()).toContain("<img src=x");
});
