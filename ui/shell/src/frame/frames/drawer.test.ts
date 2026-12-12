import { describe, expect, it } from "vitest";
import { DRAWER_MAX, drawerWidth, NARROW_MAX, reduceDrawer, STRIP } from "./drawer";

describe("narrow-width drawer", () => {
  it("opens and closes with the strip button", () => {
    expect(reduceDrawer(false, { type: "toggle" })).toBe(true);
    expect(reduceDrawer(true, { type: "toggle" })).toBe(false);
  });

  it("closes on a press on the stage and a chosen row, and stays closed if already closed", () => {
    for (const type of ["stage", "pick"] as const) {
      expect(reduceDrawer(true, { type })).toBe(false);
      expect(reduceDrawer(false, { type })).toBe(false);
    }
  });

  it("closes on Escape only when nothing inside it took the key first", () => {
    expect(reduceDrawer(true, { type: "escape", handled: false })).toBe(false);
    expect(reduceDrawer(true, { type: "escape", handled: true })).toBe(true);
    expect(reduceDrawer(false, { type: "escape", handled: false })).toBe(false);
    expect(reduceDrawer(false, { type: "escape", handled: true })).toBe(false);
  });

  it("closes when focus moves outside it and its strip button, and stays open when it moves within", () => {
    expect(reduceDrawer(true, { type: "focusout", inside: false })).toBe(false);
    expect(reduceDrawer(true, { type: "focusout", inside: true })).toBe(true);
    expect(reduceDrawer(false, { type: "focusout", inside: true })).toBe(false);
  });

  it("closes when the window widens past the narrow width, and never opens on a resize", () => {
    expect(reduceDrawer(true, { type: "resize", width: NARROW_MAX })).toBe(true);
    expect(reduceDrawer(true, { type: "resize", width: 390 })).toBe(true);
    expect(reduceDrawer(true, { type: "resize", width: NARROW_MAX + 1 })).toBe(false);
    expect(reduceDrawer(false, { type: "resize", width: 390 })).toBe(false);
  });

  it("is min(300, viewport - 44) wide", () => {
    expect(STRIP).toBe(44);
    expect(DRAWER_MAX).toBe(300);
    expect(drawerWidth(390)).toBe(300);
    expect(drawerWidth(320)).toBe(276);
    expect(drawerWidth(344)).toBe(300);
    expect(drawerWidth(30)).toBe(0);
  });
});
