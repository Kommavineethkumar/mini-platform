// The bar knows the pane, the Editor's dry runs (CONTRACT § 5, "A dry run in the pane"): what a write or an open would do,
// worked out only from the tabs and file tree the view holds.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { DRY_LINES, changeOf, dryTabMark, editorDryRun, whereIs, type DryTab, type EditorDryContext } from "../src/barPreview";
import { textHash, UNDO_ACTION, UNDO_TTL_MS, type KeptWrite } from "../src/undo";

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

describe("editor.write.undo.v1, the bar's Undo of a write", () => {
  const NOW = 1_800_000_000_000;
  const WRITTEN = CODE.replace("let sum = 0;", "let sum = 1;");
  const copy: KeptWrite = { id: "uw_1", path: "src/util.ts", before: CODE, writtenHash: textHash(WRITTEN), at: NOW - 60_000 };
  const hint = { id: "uw_1", path: "src/util.ts", writtenHash: textHash(WRITTEN) };
  const undo = (c: EditorDryContext, input: Record<string, string> = hint, now = NOW) => editorDryRun({ action: UNDO_ACTION, input }, c, now);
  const withKept = (k: KeptWrite | null | undefined, over: Parameters<typeof ctx>[0] = { savedText: { "src/util.ts": WRITTEN } }) => ({ ...ctx(over), kept: (id: string) => (k && k.id === id ? k : k === undefined ? undefined : null) });

  it("draws the lines putting the file back would change against the open tab, and names only the file and counts", () => {
    const r = undo(withKept(copy));
    expect(r?.label).toBe("“util.ts” would go back as it was before the write: 1 line added, 1 taken away");
    expect(r?.run).toMatchObject({ kind: "undo", state: "back", again: false, open: true, dirty: false, lines: 5, change: { added: 1, removed: 1 } });
    expect(r?.run.kind === "undo" && r.run.change?.lines).toEqual([{ sign: "-", text: "  let sum = 1;" }, { sign: "+", text: "  let sum = 0;" }]);
    expect(r?.label).not.toContain("sum");
    expect(dryTabMark(r?.run ?? null)).toEqual({ path: "src/util.ts", ghost: false });
  });

  it("says a put-back's own undo writes the file again as the write left it", () => {
    const back: KeptWrite = { id: "uw_2", path: "src/util.ts", before: WRITTEN, writtenHash: textHash(CODE), at: NOW - 1_000, again: true };
    const r = undo(withKept(back, { savedText: { "src/util.ts": CODE } }), { id: "uw_2", path: "src/util.ts", writtenHash: textHash(CODE) });
    expect(r?.label).toBe("“util.ts” would be written again as the write left it: 1 line added, 1 taken away");
    expect(r?.run).toMatchObject({ state: "back", again: true });
  });

  it("says the file would be left alone when it changed since, as last read here, or the tab is behind the write", () => {
    expect(undo(withKept(copy, { savedText: { "src/util.ts": "something else\n" } }))?.run).toMatchObject({ state: "changed", change: null });
    expect(undo(withKept(copy, { savedText: { "src/util.ts": "something else\n" } }))?.label).toBe("“util.ts” changed since the write, as last read here, so Undo would leave it as it is");
    expect(undo(withKept(copy, { savedText: { "src/util.ts": CODE } }))?.run).toMatchObject({ state: "behind" });
    const dirty = undo(withKept(copy, { savedText: { "src/util.ts": WRITTEN }, edited: { "src/util.ts": "typing" } }));
    expect(dirty?.run).toMatchObject({ state: "back", dirty: true });
  });

  it("says the copy is gone when the Editor keeps none, it is too old, or it is for another file or another write", () => {
    expect(undo(withKept(null))?.run).toMatchObject({ state: "gone", lines: null });
    expect(undo(withKept(null))?.label).toBe("The Editor no longer keeps the text from before that write, so “util.ts” would be left as it is");
    expect(undo(withKept(copy), hint, copy.at + UNDO_TTL_MS)?.run).toMatchObject({ state: "gone" });
    expect(undo(withKept(copy), { ...hint, path: "src/main.ts" })?.run).toMatchObject({ state: "gone" });
    expect(undo(withKept(copy), { ...hint, writtenHash: textHash("other") })?.run).toMatchObject({ state: "gone" });
  });

  it("can't tell before the copies are read, and counts the lines for a file that isn't open", () => {
    expect(undo(withKept(undefined))?.run).toMatchObject({ state: "unknown" });
    expect(undo({ ...ctx(), kept: undefined })?.run).toMatchObject({ state: "unknown" });
    const closed = undo(withKept({ ...copy, path: "src/main.ts" }, { tabs: [] }), { ...hint, path: "src/main.ts" });
    expect(closed?.run).toMatchObject({ state: "closed", open: false, lines: 5 });
    expect(closed?.label).toBe("“main.ts” isn't open here; Undo would put back its 5 lines if it still holds what the write left");
    expect(dryTabMark(closed?.run ?? null)).toBeNull();
  });

  it("draws nothing for a half-filled hint, and refuses a path outside the workspace", () => {
    expect(undo(withKept(copy), { id: "uw_1", path: "src/util.ts" })).toBeNull();
    expect(undo(withKept(copy), { ...hint, path: "../x" })?.run).toMatchObject({ kind: "refused" });
  });
});

it("the manifest declares a valid preview on the three actions the Editor dry-runs, and on nothing else", () => {
  const withPreview = manifest.actions.filter((a) => "preview" in a);
  expect(withPreview.map((a) => a.id).sort()).toEqual(["editor.open.v1", "editor.write.undo.v1", "editor.write.v1"]);
  for (const a of withPreview) expect(checkActionPreview((a as { preview: unknown }).preview, a.input)).toMatchObject({ ok: true });
});
