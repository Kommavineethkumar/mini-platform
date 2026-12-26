import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import manifest from "../manifest.json";
import { fileUrlPath, relCandidates } from "../src/paths";

describe("Editor takes open.url for file: links", () => {
  it("declares a file-only open.url handler", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.intents).toContainEqual({ intent: "open.url", title: "Open in Editor", view: "main", schemes: ["file"] });
    expect(manifest.intents).toContainEqual({ intent: "share.text", title: "Edit as a draft", view: "main" });
  });
  it("reads local file URLs only", () => {
    expect(fileUrlPath("file:///Users/vinny/mini/src/a%20b.rs")).toBe("/Users/vinny/mini/src/a b.rs");
    expect(fileUrlPath("file://localhost/tmp/x")).toBe("/tmp/x");
    expect(fileUrlPath("file:///C:/work/x.ts")).toBe("C:/work/x.ts");
    expect(fileUrlPath("file://server/share/x")).toBeNull();
    expect(fileUrlPath("https://a.example/x")).toBeNull();
    expect(fileUrlPath(42)).toBeNull();
  });
  it("finds where a path may sit in the workspace folder, innermost first", () => {
    expect(relCandidates("/home/v/mini/apps/mini/src/main.rs", "mini")).toEqual(["src/main.rs", "apps/mini/src/main.rs"]);
    expect(relCandidates("/tmp/other/x.rs", "mini")).toEqual([]);
    expect(relCandidates("c:\\users\\pat\\mini\\Src\\a.ts", "Mini")).toEqual(["Src/a.ts"]);
    expect(relCandidates("/home/v/MINI/a.rs", "mini")).toEqual([]);
    expect(relCandidates("/home/v/mini/", "mini")).toEqual([]);
  });
});
