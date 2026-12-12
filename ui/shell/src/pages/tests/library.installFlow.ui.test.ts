// @vitest-environment happy-dom
// The install dialog's first screen asks who the app is for, as the vision does; an update still names the app.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const mount = (target: InstallTarget) => act(() => render(h(InstallFlow, { target, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));

it("asks who a new install is for and names the app in the sub line", () => {
  mount({ source: { catalog: "dev.test.term" }, name: "Terminal Buddy" });
  const text = document.body.textContent ?? "";
  expect(text).toContain("Who is this for?");
  expect(text).toContain("Pick where Terminal Buddy lives.");
  expect(text).not.toContain("Install Terminal Buddy");
});

it("offers Continue and Cancel on that screen", () => {
  mount({ source: { catalog: "dev.test.term" }, name: "Terminal Buddy" });
  const labels = [...document.body.querySelectorAll("button")].map((b) => b.textContent);
  expect(labels).toContain("Continue");
  expect(labels).toContain("Cancel");
});
