import { describe, expect, it } from "vitest";
import { downloadFilterCounts, downloadKind, emptyFilterTitle, filterDownloads, matchesDownloadSearch } from "./downloadKinds";

const row = (name: string, url = "https://www.files.example/x") => ({ name, url });

describe("download kinds", () => {
  it("reads the kind from the extension, ignoring case", () => {
    expect(downloadKind("Report.PDF")).toBe("documents");
    expect(downloadKind("photo.jpeg")).toBe("images");
    expect(downloadKind("talk.mp4")).toBe("media");
    expect(downloadKind("site.tar.gz")).toBe("archives");
    expect(downloadKind("setup.exe")).toBe("other");
    expect(downloadKind(".bashrc")).toBe("other");
    expect(downloadKind("README")).toBe("other");
  });

  it("searches the file name and the site, without www", () => {
    expect(matchesDownloadSearch(row("Q3 report.pdf"), "q3")).toBe(true);
    expect(matchesDownloadSearch(row("a.pdf"), "files.ex")).toBe(true);
    expect(matchesDownloadSearch(row("a.pdf"), "www")).toBe(false);
    expect(matchesDownloadSearch(row("a.pdf", "not a url"), "zzz")).toBe(false);
    expect(matchesDownloadSearch(row("a.pdf"), "  ")).toBe(true);
  });

  it("counts each chip for the current search and filters by both", () => {
    const list = [row("a.pdf"), row("b.png"), row("c.zip"), row("d.png", "https://pics.example/d"), row("e.exe")];
    expect(downloadFilterCounts(list, "")).toEqual({ all: 5, documents: 1, images: 2, media: 0, archives: 1 });
    expect(downloadFilterCounts(list, "pics")).toEqual({ all: 1, documents: 0, images: 1, media: 0, archives: 0 });
    expect(filterDownloads(list, "images", "").map(d => d.name)).toEqual(["b.png", "d.png"]);
    expect(filterDownloads(list, "all", "")).toBe(list);
    expect(emptyFilterTitle("media", "")).toBe("No media in your downloads");
    expect(emptyFilterTitle("all", "tax")).toBe("No downloads match “tax”");
  });
});
