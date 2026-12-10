// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AskPill, pillPlace, type PillGeometry } from "../src/askPill";
import { explainIntent } from "../src/sessions";

const g: PillGeometry = { left: 10, top: 4, cellW: 8, cellH: 16, rows: 10, cols: 80, viewportY: 100 };
const span = (sy: number, ey: number, ex = 12) => ({ start: { x: 0, y: sy }, end: { x: ex, y: ey } });

describe("pillPlace", () => {
  it("sits under the last selected row at the end column", () => {
    expect(pillPlace(span(102, 103), g)).toEqual({ x: 10 + 12 * 8, y: 4 + 4 * 16, above: false });
  });
  it("moves above the first selected row at the bottom of the screen", () => {
    expect(pillPlace(span(107, 109), g)).toEqual({ x: 10 + 12 * 8, y: 4 + 6 * 16, above: true });
  });
  it("has no place once the selection scrolled out of view, or without one", () => {
    expect(pillPlace(span(90, 95), g)).toBeNull();
    expect(pillPlace(span(120, 125), g)).toBeNull();
    expect(pillPlace(undefined, g)).toBeNull();
    expect(pillPlace(span(101, 102), { ...g, cellW: 0 })).toBeNull();
  });
});

describe("AskPill", () => {
  it("is a button that asks on click and keeps the selection on press", () => {
    const host = document.createElement("div");
    const ask = vi.fn();
    const pill = new AskPill(host, ask);
    pill.render({ x: 5, y: 6, above: false });
    const b = host.querySelector<HTMLButtonElement>("button.askpill");
    if (!b) throw new Error("the pill was not drawn");
    expect(b.textContent).toBe("Ask the agent");
    expect(b.style.left).toBe("5px");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    b.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    b.click();
    expect(ask).toHaveBeenCalledTimes(1);
    pill.render(null);
    expect(host.querySelector(".askpill")).toBeNull();
    expect(pill.shown).toBe(false);
  });
});

describe("explainIntent", () => {
  it("names the folder the output came from", () => {
    expect(explainIntent("x", "zsh", "/work/app").data.prompt).toContain("in /work/app");
    expect(explainIntent("x", "zsh").data.prompt).not.toContain(" in ");
  });
});
