// @vitest-environment happy-dom
// The first Ctrl+K can beat the bar's own code: what is typed meanwhile is kept, and the place the person was in is too.
import { afterEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { paletteOpen, paletteSeed } from "../../state/store";
import { lassoSelection } from "../../state/lasso";
import { PaletteEarly, barOrigin, barPicked, forgetBarOrigin } from "./early";

let root: HTMLElement, doc: HTMLInputElement;
const start = () => {
  root = document.createElement("div"); doc = document.createElement("input"); document.body.append(doc, root);
  doc.focus(); paletteOpen.value = true;
  act(() => render(h(PaletteEarly, {}), root));
  const field = root.querySelector("input");
  if (!field) throw new Error("no early field");
  return field;
};
afterEach(() => { act(() => render(null, root)); document.body.innerHTML = ""; paletteOpen.value = false; paletteSeed.value = ""; forgetBarOrigin(); });

it("takes the keyboard at once and hands what was typed to the bar", () => {
  const field = start();
  expect(document.activeElement).toBe(field);
  field.value = "he"; field.dispatchEvent(new Event("input", { bubbles: true }));
  expect(paletteSeed.value).toBe("he");
  act(() => render(null, root)); // the bar takes its place while still open
  expect(barOrigin()).toBe(doc); // so closing the bar goes back to the field the person was in
});

it("keeps the text that was selected, though its app reports it gone once the field has the keyboard", () => {
  lassoSelection.value = { app: "dev.mini.notes", kind: "text", text: "picked", rect: { x: 0, y: 0, w: 1, h: 1 } };
  start();
  lassoSelection.value = null;
  expect(barPicked()?.text).toBe("picked");
  forgetBarOrigin();
  expect(barPicked()).toBeNull();
});

it("Escape before the bar is here closes it and gives the keyboard back", () => {
  const field = start();
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(paletteOpen.value).toBe(false);
  act(() => render(null, root));
  expect(document.activeElement).toBe(doc);
  expect(paletteSeed.value).toBe("");
});
