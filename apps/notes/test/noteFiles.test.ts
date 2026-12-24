// @vitest-environment happy-dom
// The view's side of export: handing a file to the frame's downloads. Files coming in: bring.read.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveTextFile } from "../src/noteFiles";

afterEach(() => { vi.restoreAllMocks(); });

describe("saving an exported file", () => {
  it("hands the text to the frame's downloads under the file's name", async () => {
    const blobs: Blob[] = [];
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:notes-test"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clicked: { download: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push({ download: this.download, href: this.href }); });
    expect(saveTextFile({ fileName: "Plan.md", mime: "text/markdown;charset=utf-8", text: "# Plan\n", title: "Plan" })).toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([{ download: "Plan.md", href: "blob:notes-test" }]);
    expect(blobs[0]?.type).toBe("text/markdown;charset=utf-8");
    expect(await blobs[0]?.text()).toBe("# Plan\n");
    expect(document.querySelector("a[download]")).toBeNull();
  });

  it("answers false when the frame refuses, and leaves nothing behind", () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => { throw new Error("refused"); });
    expect(saveTextFile({ fileName: "Plan.md", mime: "text/markdown", text: "x", title: "Plan" })).toBe(false);
    expect(document.querySelector("a[download]")).toBeNull();
  });
});
