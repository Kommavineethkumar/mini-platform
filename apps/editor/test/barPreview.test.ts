// The bar knows the pane, the Editor's dry runs (CONTRACT § 5, "A dry run in the pane"): what a write or an open would do,
// worked out only from the tabs and file tree the view holds.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { DRY_LINES, changeOf, dryTabMark, editorDryRun, whereIs, type DryTab, type EditorDryContext } from "../src/barPreview";

const CODE = "export function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";
function ctx(over: Partial<EditorDryContext> & { savedText?: Record<string, string>; edited?: Record<string, string> } = {}): EditorDryContext {
  const savedText = over.savedText ?? { "src/util.ts": CODE };
  const edited = over.edited ?? savedText;
  const tabs: DryTab[] = over.tabs ? [...over.tabs] : [{ path: "src/util.ts", kind: "text", dirty: false }];
  return {
    tabs, active: over.active === undefined ? tabs[0]?.path ?? null : over.active,
    saved: (p) => savedText[p], buffer: (p) => edited[p],
    dirs: over.dirs ?? { "": { entries: [{ name: "src", kind: "dir" }, { name: "README.md", kind: "file" }] }, src: { entries: [{ name: "util.ts", kind: "file" }, { name: "main.ts", kind: "file" }, { name: "deep", kind: "dir" }] } },
  };
}
const write = (input: Record<string, string | number | boolean>, c = ctx()) => editorDryRun({ action: "editor.write.v1", input }, c);
const open = (input: Record<string, string | number | boolean>, c = ctx()) => editorDryRun({ action: "editor.open.v1", input }, c);

describe("editor.write.v1", () => {
  it("compares with the open tab's saved text and lists the changed lines", () => {
    const r = write({ path: "src/util.ts", content: CODE.replace("let sum = 0;", "let sum = 1;") });
    expect(r?.label).toBe("“util.ts” would change: 1 line added, 1 taken away");
    expect(r?.run).toMatchObject({ kind: "write", state: "change", open: true, dirty: false, change: { added: 1, removed: 1, more: 0 } });
    expect(r?.run.kind === "write" && r.run.change?.lines).toEqual([{ sign: "-", text: "  let sum = 0;" }, { sign: "+", text: "  let sum = 1;" }]);
  });

  it("says nothing would change for the same text, and counts a missing last Return as no line", () => {
    expect(write({ path: "src/util.ts", content: CODE })?.label).toBe("“util.ts” already holds this text, so nothing in it would change");
    expect(write({ path: "src/util.ts", content: CODE.trimEnd() })?.run).toMatchObject({ state: "change", change: { added: 0, removed: 0 } });
  });

  it("shows at most six changed lines and counts the rest", () => {
    const r = write({ path: "src/util.ts", content: Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n") });
    if (r?.run.kind !== "write" || !r.run.change) throw new Error("expected a change");
    expect(r.run.change.lines).toHaveLength(DRY_LINES);
    expect(r.run.change.more).toBe(r.run.change.added + r.run.change.removed - DRY_LINES);
  });

  it("notes unsaved edits in the open tab", () => {
    const r = write({ path: "src/util.ts", content: "x\n" }, ctx({ tabs: [{ path: "src/util.ts", kind: "text", dirty: true }], edited: { "src/util.ts": `${CODE}// mine\n` } }));
    expect(r?.run).toMatchObject({ dirty: true, open: true });
  });

  it("tells a new file, a missing folder and a file it can't see apart, from the file tree", () => {
    expect(write({ path: "src/new.ts", content: "a\nb\n" })?.label).toBe("“new.ts” would be created with 2 lines");
    expect(write({ path: "src/main.ts", content: "a" })?.label).toBe("“main.ts” would be replaced with 1 line");
    expect(write({ path: "lib/x.ts", content: "a" })?.label).toBe("There is no folder “lib”, so writing “x.ts” would fail");
    expect(write({ path: "lib/x.ts", content: "a", createDirs: true })?.label).toBe("“x.ts” would be created with 1 line, and its folder made");
    expect(write({ path: "src/deep/x.ts", content: "" })?.run).toMatchObject({ state: "unseen", lines: 0 });
    expect(write({ path: "src/util.ts", content: "a" }, ctx({ tabs: [], dirs: {} }))?.run).toMatchObject({ state: "unseen" });
  });

  it("refuses what the worker would refuse, and draws nothing until a path and content are typed", () => {
    expect(write({ path: "../etc/passwd", content: "x" })?.label).toContain("The Editor would refuse this write");
    expect(write({ path: "src", content: "x" })?.run).toMatchObject({ kind: "refused", problem: "src is a folder, not a file." });
    expect(write({ path: "src/util.ts" })).toBeNull();
    expect(write({ content: "x" })).toBeNull();
    expect(editorDryRun({ action: "editor.read.v1", input: { path: "src/util.ts" } }, ctx())).toBeNull();
  });

  it("does not compare past its limit", () => {
    const big = "x\n".repeat(5000);
    expect(changeOf(big, "y")).toBeNull();
    expect(write({ path: "src/util.ts", content: "y" }, ctx({ savedText: { "src/util.ts": big } }))?.run).toMatchObject({ state: "large" });
  });
});

describe("editor.open.v1", () => {
  const two = ctx({ tabs: [{ path: "src/util.ts", kind: "text", dirty: false }, { path: "README.md", kind: "text", dirty: false }], savedText: { "src/util.ts": CODE, "README.md": "# Hi\n" }, active: "README.md" });
  it("brings an open tab forward, with the line it would land on", () => {
    const r = open({ path: "src/util.ts", line: 4 }, two);
    expect(r?.label).toBe("“util.ts” is already open; its tab would come to the front, at line 4");
    expect(r?.run).toMatchObject({ kind: "open", state: "switch", line: 4, lastLine: 6, lineText: "return sum;" });
    expect(dryTabMark(r?.run ?? null)).toEqual({ path: "src/util.ts", ghost: false });
  });

  it("goes to the last line when the line is past the end", () => {
    expect(open({ path: "src/util.ts", line: 99 }, two)?.label).toBe("“util.ts” is already open; its tab would come to the front, at its last line (6)");
  });

  it("says when the file is already in front", () => {
    expect(open({ path: "README.md" }, two)?.label).toBe("“README.md” is already in front, so nothing would change");
  });

  it("opens a new tab for a file in the tree, and says when the tree lacks it", () => {
    const r = open({ path: "src/main.ts", line: 2 });
    expect(r?.label).toBe("“main.ts” would open in a new tab, at line 2");
    expect(dryTabMark(r?.run ?? null)).toEqual({ path: "src/main.ts", ghost: true });
    const gone = open({ path: "src/gone.ts" });
    expect(gone?.run).toMatchObject({ state: "missing" });
    expect(dryTabMark(gone?.run ?? null)).toBeNull();
    expect(open({ path: "src" })?.run).toMatchObject({ kind: "refused" });
  });

  it("ignores a draft tab that happens to share the name", () => {
    const c = ctx({ tabs: [{ path: "src/main.ts", kind: "text", dirty: true, draft: true }] });
    expect(open({ path: "src/main.ts" }, c)?.run).toMatchObject({ state: "new" });
  });
});

describe("whereIs", () => {
  it("reads the nearest listed folder", () => {
    const dirs = ctx().dirs;
    expect(whereIs(dirs, "README.md")).toBe("file");
    expect(whereIs(dirs, "nope.md")).toBe("absent");
    expect(whereIs(dirs, "README.md/x")).toBe("nofolder");
    expect(whereIs(dirs, "a/b/c.ts")).toBe("nofolder");
    expect(whereIs(dirs, "src/a/b.ts")).toBe("nofolder");
    expect(whereIs(dirs, "src/deep/b.ts")).toBeNull();
    expect(whereIs(dirs, "src/deep/more/b.ts")).toBeNull();
  });
});

it("the manifest declares a valid preview on the two actions the Editor dry-runs, and on nothing else", () => {
  const withPreview = manifest.actions.filter((a) => "preview" in a);
  expect(withPreview.map((a) => a.id).sort()).toEqual(["editor.open.v1", "editor.write.v1"]);
  for (const a of withPreview) expect(checkActionPreview((a as { preview: unknown }).preview, a.input)).toMatchObject({ ok: true });
});
