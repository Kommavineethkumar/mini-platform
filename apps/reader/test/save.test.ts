// @vitest-environment happy-dom
// Saving a copy: the name the file is offered under, and the download handed to the browser.
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyName, saveCopy } from "../src/view/save";

describe("copyName", () => {
  it("keeps a PDF name and adds .pdf to one without it", () => {
    expect(copyName("report.pdf")).toBe("report.pdf");
    expect(copyName("notes")).toBe("notes.pdf");
  });

  it("takes the last path segment and keeps an upper-case extension as written", () => {
    expect(copyName("a/b\\c.PDF")).toBe("c.PDF");
  });

  it("falls back to document.pdf when nothing usable is left", () => {
    for (const name of ["", "  ", "...", "???"]) expect(copyName(name)).toBe("document.pdf");
  });

  it("removes control characters and the characters a file name cannot hold", () => {
    expect(copyName("a\u0007b\nc.pdf")).toBe("abc.pdf");
    expect(copyName("Q3: <draft> \"final\" | v2? *.pdf")).toBe("Q3 draft final  v2 .pdf");
    expect(copyName("  spaced out.  ")).toBe("spaced out.pdf");
  });

  it("cuts a long name to 200 characters, keeping .pdf", () => {
    const cut = copyName("x".repeat(300));
    expect(cut).toHaveLength(200);
    expect(cut).toBe("x".repeat(196) + ".pdf");
    expect(copyName("y".repeat(300) + ".Pdf")).toBe("y".repeat(196) + ".Pdf");
  });

  it("never cuts through a surrogate pair", () => {
    const cut = copyName("x".repeat(195) + "\u{1F600}" + "tail");
    expect(cut).toBe("x".repeat(195) + ".pdf");
    expect(copyName("x".repeat(194) + "\u{1F600}" + "tail")).toBe("x".repeat(194) + "\u{1F600}" + ".pdf");
  });
});

describe("saveCopy", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ""; });

  /** Stands in for the browser's blob URLs and the anchor's click, recording what each was given. */
  function watch() {
    const seen = { blobs: [] as Blob[], revoked: [] as string[], clicks: [] as { download: string; href: string; inDocument: boolean }[] };
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { seen.blobs.push(b as Blob); return `blob:reader/${seen.blobs.length}`; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((u) => { seen.revoked.push(u); });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      seen.clicks.push({ download: this.download, href: this.getAttribute("href") ?? "", inDocument: document.body.contains(this) });
    });
    return seen;
  }

  it("clicks one anchor with the name and a blob: URL, and leaves no anchor behind", () => {
    const seen = watch();
    expect(saveCopy(new Uint8Array([1, 2, 3, 4, 5]), "report.pdf")).toBe(true);
    expect(seen.clicks).toEqual([{ download: "report.pdf", href: "blob:reader/1", inDocument: true }]);
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });

  it("hands over a PDF blob of the bytes' length", () => {
    const seen = watch();
    saveCopy(new Uint8Array(1234), "a.pdf");
    expect(seen.blobs).toHaveLength(1);
    expect(seen.blobs[0]!.type).toBe("application/pdf");
    expect(seen.blobs[0]!.size).toBe(1234);
  });

  it("revokes the URL after 60 seconds, not before", () => {
    vi.useFakeTimers();
    const seen = watch();
    saveCopy(new Uint8Array(8), "a.pdf");
    vi.advanceTimersByTime(59_999);
    expect(seen.revoked).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen.revoked).toEqual(["blob:reader/1"]);
  });

  it("is false and leaves no anchor when the browser refuses", () => {
    const seen = watch();
    vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error("blocked"); });
    expect(saveCopy(new Uint8Array(8), "a.pdf")).toBe(false);
    expect(seen.clicks).toEqual([]);
    expect(document.querySelectorAll("a")).toHaveLength(0);

    vi.mocked(URL.createObjectURL).mockImplementation(() => "blob:reader/x");
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(() => { throw new Error("no downloads in this frame"); });
    expect(saveCopy(new Uint8Array(8), "a.pdf")).toBe(false);
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });
});
