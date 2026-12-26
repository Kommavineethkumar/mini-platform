// @vitest-environment happy-dom
// A long name keeps its ending, files that share a name are told apart by folder, and other kinds of file are named.
import { render } from "preact";
import { describe, expect, it } from "vitest";
import { FileName, tailStart } from "../src/fileName";
import { folderHints, kindLabel } from "../src/paths";

describe("tailStart", () => {
  it("leaves a short name whole and keeps the ending of a long one", () => {
    expect(tailStart("package.json")).toBe(0);
    const name = "a-form-field-with-a-long-name.tsx";
    expect(name.slice(tailStart(name))).toBe("-name.tsx");
    expect("a-long-name-without-any-ending".slice(tailStart("a-long-name-without-any-ending"))).toHaveLength(8);
  });
  it("never cuts a character in half", () => {
    const name = "a-rather-long-name-\u{1F600}1234.ts";
    expect(name.slice(tailStart(name)).startsWith("\u{1F600}")).toBe(true);
  });
  it("still reads as the whole name", () => {
    const root = document.createElement("div");
    render(<FileName name="a-form-field-with-a-long-name.tsx" />, root);
    expect(root.textContent).toBe("a-form-field-with-a-long-name.tsx");
  });
});

describe("folderHints", () => {
  it("names the least of the folder that tells files with one name apart", () => {
    expect([...folderHints(["src/client/index.ts", "src/server/index.ts", "README.md"])]).toEqual([["src/client/index.ts", "client"], ["src/server/index.ts", "server"]]);
    expect(folderHints(["a/ui/index.ts", "b/ui/index.ts"]).get("b/ui/index.ts")).toBe("b/ui");
    expect(folderHints(["index.ts", "src/index.ts"]).get("index.ts")).toBe("top folder");
    expect(folderHints(["a.ts", "b.ts"]).size).toBe(0);
  });
});

it("kindLabel names a file the Editor has no colours for", () => {
  expect([kindLabel("run.log", null), kindLabel("app.ts", "typescript"), kindLabel("NOTES", null), kindLabel("tool.py", null)]).toEqual(["Log", "TypeScript", "Plain text", "Plain text"]);
});
