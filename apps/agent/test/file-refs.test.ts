// File names in an answer or a command's output, read as places: what counts, and the many things that look like one and do not.
import { describe, expect, it } from "vitest";
import { fileRefOf, placesIn, splitFileRefs } from "../src/ui/fileRefs";

describe("a code span", () => {
  it.each([
    ["src/a.ts", { path: "src/a.ts" }],
    ["./src/a.ts", { path: "src/a.ts" }],
    ["src/a.ts:12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12:5", { path: "src/a.ts", line: 12, column: 5 }],
    ["src/a.ts#L12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts#L12-L20", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12-20", { path: "src/a.ts", line: 12 }],
    ["src/a.ts(12,5)", { path: "src/a.ts", line: 12, column: 5 }],
    ["a.ts:12", { path: "a.ts", line: 12 }],
    ["package.json", { path: "package.json" }],
    ["README.md", { path: "README.md" }],
    ["app/[id]/page.tsx:3", { path: "app/[id]/page.tsx", line: 3 }],
    ["app/(main)/page.tsx", { path: "app/(main)/page.tsx" }],
    [".github/workflows/ci.yml", { path: ".github/workflows/ci.yml" }],
    ["packages/@scope/x/index.d.ts", { path: "packages/@scope/x/index.d.ts" }],
    ["src/MyApp.Tests/Foo.cs:8", { path: "src/MyApp.Tests/Foo.cs", line: 8 }],
    ["Makefile:9", { path: "Makefile", line: 9 }],
    ["data/places.geojson", { path: "data/places.geojson" }],
    ["/Users/pat/code/src/a.ts:12", { path: "/Users/pat/code/src/a.ts", line: 12 }],
    ["debug.log:4", { path: "debug.log", line: 4 }],
  ])("reads %s", (text, ref) => expect(fileRefOf(text)).toEqual(ref));

  it.each([
    "https://x.com/src/a.ts:12", "file:///etc/a.ts", "x.com/src/a.ts", "github.com/pat/repo.go", "example.com", "docs.rs",
    "../a.ts:12", "src/../../a.ts", "~/a.ts", "~/.ssh/config.txt", "/a//b.ts", "C:\\a\\b.ts",
    "@mini/kit/src/a.ts", "@types/node", "react", "Node.js", "Next.js", "vercel/next.js", "1.2.3", "v1.2.x", "12:30", "1.25.0:12", "localhost:3000", "node:18",
    "console.log", "res.json", "this.c", "process.env", "Math.max", "files.read.v1", "application/vnd.api", "text/html", "and/or", "origin/main", "feature/x.v2",
    "npm test src/a.ts", "src/**/*.ts", "src/{a,b}.ts", "foo()", "a.ts:0", "src/a.ts:", "e.g.", "", "...", "src/", "rm -rf a.ts", "javascript:alert(1).ts",
  ])("leaves %s alone", (text) => expect(fileRefOf(text)).toBeUndefined());
});

describe("ordinary words", () => {
  const refs = (t: string) => (splitFileRefs(t) ?? []).flatMap((p) => (typeof p === "string" ? [] : [p.text]));
  it("finds places with a line, and joins back to the same text", () => {
    const text = "See src/a.ts:12, (src/b.ts:3:4) and [lib/c.py#L9]. Also src/d.rs:7: unused; x.ts:1,y.ts:2.";
    expect(refs(text)).toEqual(["src/a.ts:12", "src/b.ts:3:4", "lib/c.py#L9", "src/d.rs:7", "x.ts:1", "y.ts:2"]);
    expect(splitFileRefs(text)?.map((p) => (typeof p === "string" ? p : p.text)).join("")).toBe(text);
  });
  it.each([
    "Edit src/a.ts and package.json.", "At 12:30 on 1.2.3:4", "https://x.com/a.ts:12", "see x.com/a.ts:12", "../a.ts:12 and ~/b.ts:3", "@mini/a.ts:2", "ratio 3:2, foo.bar:12",
    "a.ts:12abc", "10.0.0.1:80", "localhost:3000/a",
  ])("leaves %s alone", (t) => expect(splitFileRefs(t)).toBeUndefined());
  it("reads a very long run of text quickly", () => {
    const long = `${"a.b/".repeat(20_000)}:1 ${"x.ts:1".repeat(5000)}`;
    const at = performance.now();
    splitFileRefs(long);
    fileRefOf(long);
    expect(performance.now() - at).toBeLessThan(200);
  });
});

describe("a failed command's output", () => {
  it("names each file and line once, in order, whatever tool printed it", () => {
    const out = [
      `${String.fromCharCode(27)}[31msrc/a.ts${String.fromCharCode(27)}[0m:12:5 - error TS2322: no`,
      "src/b.ts(3,9): error TS1005: ';' expected.",
      "src/a.ts:12:5: again",
      "  --> crates/x/src/lib.rs:40:2",
      '  File "tools/run.py", line 8, in main',
      "    at go (/home/pat/app/src/c.js:4:1)",
      "    at load (file:///home/pat/app/src/d.mjs:6:1)",
      "    at next (/home/pat/app/node_modules/x/i.js:4:1)",
      "    at node:internal/modules/run_main:128:12",
      "pkg\\win\\e.go:2:1: bad",
      "listening on http://localhost:3000/src/a.ts:9",
    ].join("\n");
    expect(placesIn(out).map((r) => `${r.path}:${r.line}`)).toEqual(["src/a.ts:12", "src/b.ts:3", "crates/x/src/lib.rs:40", "tools/run.py:8", "/home/pat/app/src/c.js:4", "/home/pat/app/src/d.mjs:6", "pkg/win/e.go:2"]);
  });
  it("finds nothing in plain failure text", () => expect(placesIn("npm ERR! code 1\nTests: 2 failed\n12:30:01 done")).toEqual([]));
});
