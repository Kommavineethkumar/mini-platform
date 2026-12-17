// @vitest-environment happy-dom
// A long message you sent folds to a preview with "Show more"; a short one shows whole.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { LongText, foldPreview } from "../src/ui/LongText";

describe("long messages fold", () => {
  it("leaves short text whole", () => {
    expect(foldPreview("hello\nthere")).toBeUndefined();
  });

  it("folds many lines or many characters", () => {
    expect(foldPreview(Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n"))).toMatch(/line 7…$/);
    const long = "word ".repeat(400);
    const p = foldPreview(long)!;
    expect(p.length).toBeLessThan(620);
    expect(p.endsWith("…")).toBe(true);
  });

  it("opens and closes with the toggle", async () => {
    const root = document.createElement("div");
    const text = "x ".repeat(1000);
    await act(() => render(<LongText text={text} />, root));
    const btn = root.querySelector<HTMLButtonElement>(".msg-fold-btn")!;
    expect(btn.textContent).toContain("Show more");
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    await act(() => btn.click());
    expect(root.textContent).toContain(text);
    expect(root.querySelector(".msg-fold-btn")!.textContent).toBe("Show less");
  });
});
