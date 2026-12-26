// @vitest-environment happy-dom
// A panel beside the terminal settles in when a press opened it; one that takes the place of another only brings what is in it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SidePanel } from "../src/SidePanel";

let el: HTMLDivElement, played: string[] = [];
const animate = HTMLElement.prototype.animate;
beforeEach(() => {
  el = document.body.appendChild(document.createElement("div"));
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(this.className); return { cancel() {}, onfinish: null, oncancel: null } as unknown as Animation; };
});
afterEach(() => { act(() => render(null, el)); el.remove(); HTMLElement.prototype.animate = animate; vi.restoreAllMocks(); });
const show = (name: string | null) => act(() => render(name && <SidePanel key={name} title={name} over={false} focus={false} onClose={() => {}}>{name}</SidePanel>, el));

it("settles as a whole, and in the place of another only its body", () => {
  let now = performance.now() + 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  show("List");
  expect(played).toEqual([]); // Mini opened it, not a press.
  show(null);
  now += 1000;
  act(() => document.body.click());
  show("List");
  expect(played).toEqual(["spanel"]);
  now += 1000;
  act(() => document.body.click());
  show("Runbook");
  expect(played).toEqual(["spanel", "spanel-body"]);
});
