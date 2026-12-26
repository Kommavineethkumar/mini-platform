// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { ROW_H, rowHeight } from "../src/ui/gridctl";

const root = document.documentElement;
afterEach(() => root.style.removeProperty("--text-scale"));

describe("grid rows and the text size", () => {
  it("keep the design height at the normal and the small size", () => {
    expect(rowHeight()).toBe(ROW_H);
    root.style.setProperty("--text-scale", "0.9");
    expect(rowHeight()).toBe(ROW_H);
  });
  it("grow with larger text, so the greeting is not cut", () => {
    root.style.setProperty("--text-scale", "1.3");
    expect(rowHeight()).toBe(195);
  });
});
