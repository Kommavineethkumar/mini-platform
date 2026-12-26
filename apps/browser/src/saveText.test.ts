// @vitest-environment happy-dom
// X-ray's Save report (round sixty-nine): the text goes to this frame's downloads as one file, and nothing else is kept.
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveBlob, saveText } from "./saveText";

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

describe("saveBlob", () => {
  it("save_blob_hands_the_bytes_to_downloads_with_their_type_and_revokes_the_address_later", async () => {
    vi.useFakeTimers();
    try {
      const blobs: Blob[] = [];
      vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:mini/2"; });
      const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
      const clicks: string[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicks.push(this.download); });
      expect(saveBlob("door.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png")).toBe(true);
      expect(clicks).toEqual(["door.png"]);
      expect(blobs[0].type).toBe("image/png");
      expect([...new Uint8Array(await blobs[0].arrayBuffer())]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect(revoke).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60_000);
      expect(revoke).toHaveBeenCalledWith("blob:mini/2");
    } finally { vi.useRealTimers(); }
  });

  it("save_blob_returns_false_when_the_frame_refuses_and_leaves_nothing_behind", () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:mini/3");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { throw new Error("refused"); });
    expect(saveBlob("door.png", new Uint8Array([1]), "image/png")).toBe(false);
    expect(revoke).toHaveBeenCalledWith("blob:mini/3");
    expect(document.querySelector("a[download]")).toBeNull();
  });
});
