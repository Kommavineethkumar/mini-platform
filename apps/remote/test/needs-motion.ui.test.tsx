// @vitest-environment happy-dom
// Needs you draws its cards in the order they were asked, the followed app's first. The card that leaves is the one that was answered.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptySnapshot } from "../src/model";
import type { RemotePendingRequest } from "../src/protocol";
import { NeedsList } from "../src/ui/Requests";
import type { RemoteCtl } from "../src/ui/state";

let root: HTMLElement;
const animate = HTMLElement.prototype.animate;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  HTMLElement.prototype.animate = () => ({ cancel() {}, finish() {}, addEventListener() {}, finished: new Promise(() => {}), onfinish: null, oncancel: null }) as unknown as Animation;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 100 + 50 * [...(this.parentElement?.children ?? [])].indexOf(this), 300, 40);
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); HTMLElement.prototype.animate = animate; vi.restoreAllMocks(); });

const ask = (id: string, createdAt: number) => ({ id, kind: "question", summary: id, prompt: `About ${id}?`, risk: "low", actor: { kind: "agent" }, createdAt, expiresAt: Date.now() + 600_000 }) as unknown as RemotePendingRequest;
const show = (requests: RemotePendingRequest[]) => act(() => render(<NeedsList ctl={{ snapshot: { ...emptySnapshot(), requests }, target: { app: null }, feedback: {}, settings: {}, visible: false, via: "mini" } as unknown as RemoteCtl} />, root));

it("the card that leaves is the one that was answered, however the requests came in", () => {
  const [first, second, third] = [ask("first", 1), ask("second", 2), ask("third", 3)];
  show([third, first, second]);
  const drawn = () => [...root.querySelectorAll("article:not([data-exit] article, [data-exit])")].map((a) => a.getAttribute("aria-label"));
  expect(drawn()).toEqual(["first", "second", "third"]);
  act(() => document.body.click());
  show([third, second]);
  expect(drawn()).toEqual(["second", "third"]);
  expect([...document.querySelectorAll("[data-exit]")].map((x) => x.textContent?.match(/About (\w+)/)?.[1])).toEqual(["first"]);
});
