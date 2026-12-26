// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labTilt } from "../../state/labs";
import { TILT_MAX, tiltFrom, tiltMove, tiltRest } from "./tilt";

function tile(): { btn: HTMLElement; ico: HTMLElement; row: HTMLElement } {
  const row = document.createElement("div");
  row.className = "lc-row";
  const btn = document.createElement("button");
  btn.className = "lc-open";
  const ico = document.createElement("span");
  ico.className = "lc-ico";
  btn.appendChild(ico);
  row.appendChild(btn);
  document.body.appendChild(row);
  btn.getBoundingClientRect = () => ({ left: 100, top: 50, width: 80, height: 100, right: 180, bottom: 150, x: 100, y: 50, toJSON: () => ({}) });
  return { btn, ico, row };
}

const move = (btn: HTMLElement, x: number, y: number, pointerType = "mouse") =>
  tiltMove({ currentTarget: btn, clientX: x, clientY: y, pointerType } as unknown as PointerEvent);

describe("tiltFrom", () => {
  it("is flat at the centre and turns most at the edges", () => {
    expect(tiltFrom(40, 50, 80, 100)).toEqual({ turnX: 0, turnY: -0, lightX: 50, lightY: 50 });
    expect(tiltFrom(80, 0, 80, 100)).toEqual({ turnX: TILT_MAX, turnY: TILT_MAX, lightX: 100, lightY: 0 });
    expect(tiltFrom(0, 100, 80, 100)).toEqual({ turnX: -TILT_MAX, turnY: -TILT_MAX, lightX: 0, lightY: 100 });
  });
  it("never turns past the edge, and an empty box stays flat", () => {
    expect(tiltFrom(400, -300, 80, 100).turnX).toBe(TILT_MAX);
    expect(tiltFrom(10, 10, 0, 0)).toEqual({ turnX: 0, turnY: 0, lightX: 50, lightY: 50 });
  });
});

describe("tiltMove and tiltRest", () => {
  beforeEach(() => { labTilt.value = true; document.documentElement.removeAttribute("data-motion"); });
  afterEach(() => { labTilt.value = false; document.body.innerHTML = ""; document.documentElement.removeAttribute("data-motion"); });

  it("leans the icon toward the pointer, then springs back when it leaves", () => {
    const { btn, ico } = tile();
    move(btn, 180, 50);
    expect(ico.getAttribute("data-tilt")).toBe("on");
    expect(ico.style.getPropertyValue("--tilt-x")).toBe(`${TILT_MAX.toFixed(2)}deg`);
    expect(ico.style.getPropertyValue("--tilt-y")).toBe(`${TILT_MAX.toFixed(2)}deg`);
    expect(ico.style.getPropertyValue("--light-x")).toBe("100.0%");
    tiltRest(btn);
    expect(ico.getAttribute("data-tilt")).toBe("rest");
    expect(ico.style.getPropertyValue("--tilt-x")).toBe("0deg");
  });

  it("does nothing with the lab off", () => {
    labTilt.value = false;
    const { btn, ico } = tile();
    move(btn, 180, 50);
    expect(ico.hasAttribute("data-tilt")).toBe(false);
  });

  it("stays still for touch, reduced motion and a tile being dragged", () => {
    const { btn, ico, row } = tile();
    move(btn, 180, 50, "touch");
    expect(ico.hasAttribute("data-tilt")).toBe(false);
    document.documentElement.setAttribute("data-motion", "reduced");
    move(btn, 180, 50);
    expect(ico.hasAttribute("data-tilt")).toBe(false);
    document.documentElement.removeAttribute("data-motion");
    move(btn, 180, 50);
    expect(ico.getAttribute("data-tilt")).toBe("on");
    row.setAttribute("data-lift", "");
    move(btn, 120, 60);
    expect(ico.getAttribute("data-tilt")).toBe("rest");
    expect(ico.style.getPropertyValue("--tilt-x")).toBe("0deg");
  });
});
