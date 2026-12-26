// @vitest-environment happy-dom
// What moves on Home: a card that was answered fades where it stood and the rest closes up; nothing is drawn again once titles are held back.
import { applyMotion, markActed } from "@mini/kit";
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HomeColumn, useHomeCard, useHomeRows } from "./homeMoves";

let played: { el: HTMLElement; frames: Keyframe[] }[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

function Card({ id, quiet }: { id: string | null; quiet: boolean }) {
  useHomeCard("kick", id, quiet);
  return id && !quiet ? h("section", { "data-home-card": "kick", class: "card" }, id) : null;
}
function Rows({ keys }: { keys: string[] }) {
  useHomeRows("now", keys);
  return keys.length ? h("section", { "data-home": "now", class: "rows" }, h("ul", null, keys.map((k) => h("li", { key: k, "data-flip-key": k }, k)))) : null;
}
function Page({ id, quiet, keys }: { id: string | null; quiet: boolean; keys: string[] }) {
  const col = useRef<HTMLDivElement>(null);
  return h(HomeColumn.Provider, { value: col }, h("div", { ref: col, class: "col" }, h(Card, { id, quiet }), h(Rows, { keys }), h("footer", null, "Apps")));
}
const show = (id: string | null, keys: string[] = [], quiet = false) => act(() => render(h(Page, { id, quiet, keys }), root));
/** Everything is 40 px tall, one under the other. */
const top = (el: Element): number => { let y = 0; for (let n: Element | null = el; n && n !== root; n = n.parentElement) for (let s = n.previousElementSibling; s; s = s.previousElementSibling) y += s.hasAttribute("data-exit") ? 0 : s.querySelectorAll("li:not([data-exit])").length * 40 || 40; return y; };
const moves = () => played.map((p) => `${p.el.hasAttribute("data-exit") ? "leaves " : ""}${p.el.textContent}${p.frames[0]?.transform && p.frames[0].transform !== "none" ? ` ${p.frames[0].transform}` : ""}`);

beforeEach(() => {
  played = [];
  proto.animate = function (this: HTMLElement, frames: Keyframe[]) { played.push({ el: this, frames }); return { onfinish: null, oncancel: null, cancel() {} }; };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return new DOMRect(0, top(this), 300, 40); });
  root = document.body.appendChild(document.createElement("div"));
  applyMotion("full");
});
afterEach(() => { act(() => render(null, root)); root.remove(); delete proto.animate; applyMotion("system"); vi.restoreAllMocks(); });

it("a card that was answered fades where it stood, and what is under it closes up", async () => {
  show("Launch"); markActed(); show(null);
  await Promise.resolve();
  expect(moves()).toEqual(["leaves Launch", "Apps translate(0px, 40px)"]);
});

it("a row that was dealt with does the same, also when it was the last of its part", async () => {
  show(null, ["a", "b"]); markActed(); show(null, ["b"]);
  await Promise.resolve();
  expect(moves()).toEqual(["leaves a", "b translate(0px, 40px)", "Apps translate(0px, 40px)"]);
  played = [];
  markActed(); show(null, []);
  await Promise.resolve();
  expect(moves()).toEqual(["leaves b", "Apps translate(0px, 40px)"]);
});

it("is simply gone when it went by itself, and what is held back is not drawn again as it goes", async () => {
  show("Launch");
  const box = root.appendChild(document.createElement("input"));
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  show(null);
  await Promise.resolve();
  show("Launch"); markActed(); show("Launch", [], true);
  await Promise.resolve();
  expect(moves()).toEqual([]);
});
