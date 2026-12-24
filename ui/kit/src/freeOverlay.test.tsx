// @vitest-environment happy-dom
// A dialog opened inside a panel that slid in covers the pane, not the panel (freeOverlay.ts).
import { afterEach, beforeEach, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Dialog } from "./index";

class Arrival {
  playState: "running" | "finished" = "finished";
  held = true;
  finished: Promise<void>;
  end: () => void = () => {};
  constructor(private el: HTMLElement, private keys: Keyframe[], private endsAt = "", private endless = false) {
    this.finished = new Promise((go) => { this.end = () => { this.playState = "finished"; go(); }; });
    el.style.transform = endsAt;
  }
  effect = { getKeyframes: () => this.keys, getTiming: () => ({ iterations: this.endless ? Infinity : 1 }) };
  cancel() { this.held = false; this.el.style.transform = ""; }
  play() { this.held = true; }
  finish() { this.playState = "finished"; this.el.style.transform = this.endsAt; }
}

let root: HTMLElement;
let panel: HTMLElement;
const slide: Keyframe[] = [{ transform: "translateX(12px)" }, { transform: "none" }];
const around = (a: Arrival) => { (panel as unknown as { getAnimations: () => Arrival[] }).getAnimations = () => [a]; };
const open = () => act(() => { render(<Dialog title="Close without keeping your idea?" onClose={() => {}}>Your idea is not kept.</Dialog>, root); });

beforeEach(() => {
  panel = document.body.appendChild(document.createElement("aside"));
  root = panel.appendChild(document.createElement("div"));
});
afterEach(() => { act(() => { render(null, root); }); panel.remove(); });

it("lets go of the finished arrival of the panel around it", async () => {
  const a = new Arrival(panel, slide);
  around(a);
  await open();
  expect(a.held).toBe(false);
});

it("waits for one that is still running, and lets go as it ends", async () => {
  const a = new Arrival(panel, slide);
  a.playState = "running";
  around(a);
  await open();
  expect(a.held).toBe(true);
  a.end();
  await a.finished;
  await Promise.resolve();
  expect(a.held).toBe(false);
});

it("leaves an arrival that ends away from where the panel rests, one that only fades, and one that never ends", async () => {
  const moved = new Arrival(panel, slide, "translateX(40px)");
  around(moved);
  await open();
  expect([moved.held, panel.style.transform]).toEqual([true, "translateX(40px)"]);
  act(() => { render(null, root); });
  const fade = new Arrival(panel, [{ opacity: 0 }, { opacity: 1 }]);
  around(fade);
  await open();
  expect(fade.held).toBe(true);
  act(() => { render(null, root); });
  const endless = new Arrival(panel, slide, "", true);
  endless.playState = "running";
  around(endless);
  await open();
  expect(endless.held).toBe(true);
});
