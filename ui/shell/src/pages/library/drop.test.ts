import { describe, expect, it } from "vitest";
import { baseName, fileUrlToPath, isZipHeader, packageLine, pathFromText, pathFromUriList, readDrop } from "./drop";

const dt = (data: Record<string, string>, files: unknown[] = []) => ({ getData: (t: string) => data[t] ?? "", files: files as never });

describe("paths from drops", () => {
  it("turns file URLs into paths", () => {
    expect(fileUrlToPath("file:///Users/me/My%20Apps/notes-1.0.0.minipkg")).toBe("/Users/me/My Apps/notes-1.0.0.minipkg");
    expect(fileUrlToPath("file:///C:/Builds/x.minipkg")).toBe("C:/Builds/x.minipkg");
    expect(fileUrlToPath("file://server/share/x.minipkg")).toBe("//server/share/x.minipkg");
    expect(fileUrlToPath("https://x.test/a.minipkg")).toBeNull();
  });
  it("reads the first file URL of a uri-list", () => {
    expect(pathFromUriList("# from Finder\r\nhttps://x.test\r\nfile:///tmp/a.minipkg\r\nfile:///tmp/b.minipkg")).toBe("/tmp/a.minipkg");
    expect(pathFromUriList("")).toBeNull();
  });
  it("accepts typed paths dropped as text", () => {
    expect(pathFromText("~/builds/a.minipkg")).toBe("~/builds/a.minipkg");
    expect(pathFromText("D:\\builds\\a.minipkg")).toBe("D:\\builds\\a.minipkg");
    expect(pathFromText("hello")).toBeNull();
  });
});

describe("readDrop", () => {
  it("prefers a native path on the File", () => {
    const f = { name: "a.minipkg", path: "/x/a.minipkg" };
    expect(readDrop(dt({ "text/uri-list": "file:///other.minipkg" }, [f]))).toEqual({ kind: "path", path: "/x/a.minipkg", file: f });
  });
  it("keeps the File beside a uri-list path when it is the same file, for its size (LIB-05)", () => {
    const f = { name: "a.minipkg", size: 38_912 };
    expect(readDrop(dt({ "text/uri-list": "file:///x/a.minipkg" }, [f]))).toEqual({ kind: "path", path: "/x/a.minipkg", file: f });
    expect(readDrop(dt({ "text/uri-list": "file:///x/other.minipkg" }, [f]))).toEqual({ kind: "path", path: "/x/other.minipkg" });
  });
  it("falls back to the uri-list, then text, then the bare File", () => {
    expect(readDrop(dt({ "text/uri-list": "file:///x/a.minipkg" }))).toEqual({ kind: "path", path: "/x/a.minipkg" });
    expect(readDrop(dt({ "text/plain": "/x/b.minipkg" }))).toEqual({ kind: "path", path: "/x/b.minipkg" });
    const f = { name: "c.minipkg" };
    expect(readDrop(dt({}, [f]))).toEqual({ kind: "file", file: f });
    expect(readDrop(dt({}))).toEqual({ kind: "none" });
    expect(readDrop(null)).toEqual({ kind: "none" });
  });
  it("survives engines that throw on getData", () => {
    expect(readDrop({ getData: () => { throw new Error("protected"); }, files: [] as never })).toEqual({ kind: "none" });
  });
});

it("recognises the zip header of a package", () => {
  expect(isZipHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).toBe(true);
  expect(isZipHeader(new Uint8Array([0x7b, 0x22]))).toBe(false);
});

it("names a chosen package, with its size when the engine gave the file (LIB-05)", () => {
  expect(baseName("C:\\Builds\\q.minipkg")).toBe("q.minipkg");
  expect(packageLine("/Users/me/quick-commands-0.1.0.minipkg", { size: 38_912 })).toBe("quick-commands-0.1.0.minipkg · 38 KB");
  expect(packageLine(" /tmp/a.minipkg ")).toBe("a.minipkg");
});
