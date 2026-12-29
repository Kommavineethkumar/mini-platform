// @vitest-environment happy-dom
// The Agent side column's glide (sideGlide.ts): only an opening the person asked for moves, the column's hidden width runs
// from its whole width to nothing (and back on close), the close lands after the glide, and reduced motion skips it all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIDE_GLIDE_MS, SIDE_GLIDING, SIDE_HIDE, armSideGlide, glideSideIn, glideSideOut } from "./sideGlide";
import { setFramePlacer } from "./layer/placeNow";

let frames: FrameRequestCallback[] = [];
let now = 0;
const tick = (ms: number) => { now += ms; const run = frames; frames = []; for (const f of run) f(now); };

function setup(width = 360) {
  document.body.innerHTML = `<div class="shell"><div class="panes"><section class="pane" data-pane="b"></section><section class="pane" data-pane="a1" data-side-col=""></section></div></div>`;
  const shell = document.querySelector<HTMLElement>(".shell"), pane = document.querySelector<HTMLElement>('[data-pane="a1"]');
  if (!shell || !pane) throw new Error("fixture missing");
  Object.defineProperty(pane, "offsetWidth", { value: width, configurable: true });
  return { shell, pane };
}
const hide = (shell: HTMLElement) => shell.style.getPropertyValue(SIDE_HIDE);

beforeEach(() => {
  frames = []; now = 1000;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frames.push(f); return frames.length; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(performance, "now").mockImplementation(() => now);
  document.documentElement.removeAttribute("data-motion");
});
afterEach(() => { tick(5000); tick(5000); vi.restoreAllMocks(); vi.unstubAllGlobals(); setFramePlacer(null); document.body.innerHTML = ""; });

describe("glideSideIn", () => {
  it("does nothing for a panel that is simply there", () => {
    const { shell, pane } = setup();
    glideSideIn(pane);
    expect(shell.classList.contains(SIDE_GLIDING)).toBe(false);
    expect(hide(shell)).toBe("");
  });
  it("starts fully hidden before the first paint, places the frames each step, and ends at rest", () => {
    const { shell, pane } = setup(360);
    const place = vi.fn();
    setFramePlacer(place);
    armSideGlide();
    glideSideIn(pane);
    expect(shell.classList.contains(SIDE_GLIDING)).toBe(true);
    expect(hide(shell)).toBe("360px");
    expect(place).toHaveBeenCalledWith(true);
    tick(16);
    expect(Number.parseFloat(hide(shell))).toBeLessThan(300); // the first frame moves already
    tick(SIDE_GLIDE_MS / 3);
    expect(Number.parseFloat(hide(shell))).toBeLessThan(120); // and most of the way is behind it by a third of the time
    tick(SIDE_GLIDE_MS);
    expect(shell.classList.contains(SIDE_GLIDING)).toBe(false);
    expect(hide(shell)).toBe("");
  });
  it("is armed for one opening only, and not for long", () => {
    const { shell, pane } = setup();
    armSideGlide();
    now += 5000;
    glideSideIn(pane);
    expect(shell.classList.contains(SIDE_GLIDING)).toBe(false);
  });
  it("does not move under reduced motion", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const { shell, pane } = setup();
    armSideGlide();
    glideSideIn(pane);
    expect(shell.classList.contains(SIDE_GLIDING)).toBe(false);
  });
});

describe("glideSideOut", () => {
  it("hides the column, then closes, and rests once the pane has gone", () => {
    const { shell, pane } = setup(360);
    const close = vi.fn(() => pane.remove());
    expect(glideSideOut("a1", close)).toBe(true);
    expect(hide(shell)).toBe("0px");
    tick(16);
    tick(SIDE_GLIDE_MS / 3);
    expect(Number.parseFloat(hide(shell))).toBeGreaterThan(240);
    expect(close).not.toHaveBeenCalled();
    tick(SIDE_GLIDE_MS);
    expect(close).toHaveBeenCalledTimes(1);
    expect(shell.classList.contains(SIDE_GLIDING)).toBe(false);
    expect(hide(shell)).toBe("");
  });
  it("leaves anything but the side column, and reduced motion, to close at once", () => {
    setup();
    const close = vi.fn();
    expect(glideSideOut("b", close)).toBe(false);
    document.documentElement.setAttribute("data-motion", "reduced");
    expect(glideSideOut("a1", close)).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });
  it("does not start twice for one close", () => {
    setup();
    const close = vi.fn();
    expect(glideSideOut("a1", close)).toBe(true);
    expect(glideSideOut("a1", close)).toBe(false);
  });
});
