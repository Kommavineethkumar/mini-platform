// @vitest-environment happy-dom
// The bar knows the pane, filled in from the pane (CONTRACT § 5): when the bar asks through `mini.bar.onFill`, Files answers
// from what its pane shows (the open file, the folder on screen, the checkpoint open to compare), for its own actions only.
// Nothing is read, written or stored.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import manifestJson from "../manifest.json";

vi.mock("@mini/sdk", () => ({ mini: {} }));
const { filesFill, useBarFill } = await import("../src/barFill");
type Ask = { action: string; fields: readonly string[] };
type Ctx = Parameters<typeof filesFill>[1];

const ctx: Ctx = {
  folder: "docs/notes",
  selection: "docs/notes/ring-buffers.md",
  checkpoints: [{ id: "cp_1", path: "docs/notes/ring-buffers.md", label: "Before restore" }, { id: "cp_2", path: "docs/notes/ring-buffers.md", label: "" }],
  inspected: null,
};

describe("filesFill", () => {
  it("fills the path with the open file for read, write and checkpoints", () => {
    for (const action of ["files.read.v1", "files.write.v1", "files.checkpoint.create.v1", "files.checkpoint.list.v1"]) {
      expect(filesFill({ action, fields: ["path", "content"] }, ctx)).toEqual({ path: { value: "docs/notes/ring-buffers.md", label: "“ring-buffers.md”, the file open in this pane" } });
    }
  });
  it("fills the path with the folder on screen for a listing, a search and bookmarks", () => {
    for (const action of ["files.list.v1", "files.search.v1", "files.bookmark.add.v1", "files.bookmark.remove.v1"]) {
      expect(filesFill({ action, fields: ["path"] }, ctx)).toEqual({ path: { value: "docs/notes", label: "“notes”, the folder on screen" } });
    }
  });
  it("renames the open file, else the folder on screen, never the workspace folder", () => {
    expect(filesFill({ action: "files.rename.v1", fields: ["path", "name"] }, ctx)?.path?.value).toBe("docs/notes/ring-buffers.md");
    expect(filesFill({ action: "files.rename.v1", fields: ["path", "name"] }, { ...ctx, selection: null })?.path?.value).toBe("docs/notes");
    expect(filesFill({ action: "files.rename.v1", fields: ["path"] }, { ...ctx, folder: "", selection: null })).toBeNull();
    expect(filesFill({ action: "files.bookmark.add.v1", fields: ["path"] }, { ...ctx, folder: "" })).toBeNull();
  });
  it("fills a checkpoint's id only from the one open to compare", () => {
    const ask = { action: "files.checkpoint.restore.v1", fields: ["id"] };
    expect(filesFill(ask, ctx)).toBeNull();
    expect(filesFill(ask, { ...ctx, inspected: "cp_1" })).toEqual({ id: { value: "cp_1", label: "“Before restore”, the checkpoint open to compare" } });
    expect(filesFill({ action: "files.checkpoint.diff.v1", fields: ["id"] }, { ...ctx, inspected: "cp_2" })?.id?.label).toBe("“ring-buffers.md”, the checkpoint open to compare");
    expect(filesFill(ask, { ...ctx, inspected: "cp_gone" })).toBeNull();
  });
  it("fills nothing for a new file, another action, no matching field, nothing open or a path it can't hand over", () => {
    expect(filesFill({ action: "files.create.v1", fields: ["path"] }, ctx)).toBeNull();
    expect(filesFill({ action: "notes.update.v1", fields: ["path"] }, ctx)).toBeNull();
    expect(filesFill({ action: "files.read.v1", fields: ["maxBytes"] }, ctx)).toBeNull();
    expect(filesFill({ action: "files.read.v1", fields: ["path"] }, { ...ctx, selection: null })).toBeNull();
    expect(filesFill({ action: "files.read.v1", fields: ["path"] }, { ...ctx, selection: "/etc/hosts" })).toBeNull();
    expect(filesFill({ action: "files.read.v1", fields: ["path"] }, { ...ctx, selection: "a‮b.md" })).toBeNull();
  });
  it("keeps a long name's label short", () => {
    const long = `docs/${"x".repeat(120)}.md`;
    const got = filesFill({ action: "files.read.v1", fields: ["path"] }, { ...ctx, selection: long });
    expect(got?.path?.value).toBe(long);
    expect((got?.path?.label ?? "").length).toBeLessThanOrEqual(80);
  });
});

describe("useBarFill", () => {
  let root: HTMLElement | null = null;
  afterEach(() => { if (root) { act(() => render(null, root as HTMLElement)); root.remove(); root = null; } });
  it("answers from what the view holds when the bar asks, and stops when it goes", () => {
    let handler: ((req: Ask) => unknown) | null = null;
    const off = vi.fn();
    const bar = { onFill: (h: (req: Ask) => unknown) => { handler = h; return off; } };
    function Probe({ selection }: { selection: string | null }) { useBarFill(() => ({ ...ctx, selection }), bar as never); return null; }
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(<Probe selection="a.md" />, root as HTMLElement));
    const ask = (): unknown => (handler as unknown as (req: Ask) => unknown)({ action: "files.read.v1", fields: ["path"] });
    expect(ask()).toEqual({ path: { value: "a.md", label: "“a.md”, the file open in this pane" } });
    act(() => render(<Probe selection={null} />, root as HTMLElement));
    expect(ask()).toBeNull();
    act(() => render(null, root as HTMLElement));
    expect(off).toHaveBeenCalledTimes(1);
  });
  it("does nothing with an older SDK", () => {
    function Probe() { useBarFill(() => ctx, {}); return null; }
    root = document.createElement("div"); document.body.appendChild(root);
    expect(() => act(() => render(<Probe />, root as HTMLElement))).not.toThrow();
  });
});

describe("the manifest", () => {
  // The shell asks only for one of the pane's own actions that changes nothing outside the app, and only for a plain empty
  // field with no default (paneFill.ts `paneFillAsk`), so every action this fills must be one the bar would ask about.
  const manifest = manifestJson as unknown as { actions: { id: string; sideEffect: string; input?: { properties?: Record<string, { type?: string; default?: unknown }> } }[] };
  it.each([["files.read.v1", "path"], ["files.write.v1", "path"], ["files.checkpoint.create.v1", "path"], ["files.checkpoint.list.v1", "path"], ["files.list.v1", "path"], ["files.search.v1", "path"], ["files.bookmark.add.v1", "path"], ["files.bookmark.remove.v1", "path"], ["files.rename.v1", "path"], ["files.checkpoint.diff.v1", "id"], ["files.checkpoint.restore.v1", "id"]])("%s is one the bar asks about, for %s", (id, key) => {
    const a = manifest.actions.find((x) => x.id === id);
    expect(a?.sideEffect === "none" || a?.sideEffect === "local").toBe(true);
    const p = a?.input?.properties?.[key];
    expect(p?.type).toBe("string");
    expect(p?.default).toBeUndefined();
  });
});
