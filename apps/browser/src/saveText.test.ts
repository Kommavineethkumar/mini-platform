// @vitest-environment happy-dom
// X-ray's Save report (round sixty-nine): the text goes to this frame's downloads as one file, and nothing else is kept.
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveText } from "./saveText";

afterEach(() => { vi.restoreAllMocks(); });

describe("saveText", () => {
  it("hands one plain text file to downloads under the given name and leaves nothing in the page", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:mini/1"; });
    const clicks: { name: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicks.push({ name: this.download, href: this.href }); });
    expect(saveText("x-ray-news.test-2026-12-12-1405.txt", "X-ray of news.test\n")).toBe(true);
    expect(clicks).toEqual([{ name: "x-ray-news.test-2026-12-12-1405.txt", href: "blob:mini/1" }]);
    expect(blobs).toHaveLength(1);
    expect(blobs[0].type).toBe("text/plain;charset=utf-8");
    expect(await blobs[0].text()).toBe("X-ray of news.test\n");
    expect(document.querySelector("a[download]")).toBeNull();
  });

  it("says so when this frame refuses", () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => { throw new Error("no"); });
    expect(saveText("a.txt", "x")).toBe(false);
    expect(document.querySelector("a[download]")).toBeNull();
  });
});
