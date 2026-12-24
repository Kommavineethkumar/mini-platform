// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { toasts } from "../state/store";
import { OverlayGuard } from "./OverlayGuard";

const open = signal(false), bad = signal(true);
function Bar() { if (bad.value) throw new TypeError("name.startsWith is not a function"); return h("p", { class: "bar" }, "Search"); }
function Layer() { return open.value ? h(OverlayGuard, { name: "Search", close: () => { open.value = false; }, children: h(Bar, {}) }) : null; }
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); vi.spyOn(console, "error").mockImplementation(() => {}); act(() => render(h(Layer, {}), root)); });
afterEach(() => { act(() => render(null, root)); root.remove(); open.value = false; toasts.value = []; vi.restoreAllMocks(); });

it("closes a layer that breaks, says which one, and opens it again once it works", () => {
  bad.value = true;
  act(() => { open.value = true; });
  expect(open.value).toBe(false);
  expect(toasts.value.map((t) => t.text)).toEqual(["Search had to close because of a problem. Your work is not affected."]);
  bad.value = false;
  act(() => { open.value = true; });
  expect(root.querySelector(".bar")?.textContent).toBe("Search");
});
