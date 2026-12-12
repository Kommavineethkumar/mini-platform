// @vitest-environment happy-dom
// The bar knows the pane, filled in from the pane (CONTRACT § 5): when the bar asks through `mini.bar.onFill`, the Editor
// answers with the file in front, by name, for its own open, read and write. Nothing is read, written or stored.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import manifestJson from "../manifest.json";

vi.mock("@mini/sdk", () => ({ mini: {} }));
const { editorFill, useBarFill } = await import("../src/barFill");
type Ask = { action: string; fields: readonly string[] };
type Ctx = Parameters<typeof editorFill>[1];

const ctx: Ctx = {
  tabs: [
    { path: "src/queue.ts", name: "queue.ts", kind: "text" },
    { path: "assets/logo.png", name: "logo.png", kind: "binary" },
    { path: "draft:1234", name: "Untitled", kind: "text", draft: true },
  ],
  active: "src/queue.ts",
};

describe("editorFill", () => {
  it("fills the path with the file in front for open, read and write", () => {
    for (const action of ["editor.open.v1", "editor.read.v1", "editor.write.v1"]) {
      expect(editorFill({ action, fields: ["path", "content"] }, ctx)).toEqual({ path: { value: "src/queue.ts", label: "“queue.ts”, the file open in this pane" } });
    }
  });
  it("reads a binary file in front but never fills a write over it", () => {
    const bin = { ...ctx, active: "assets/logo.png" };
    expect(editorFill({ action: "editor.read.v1", fields: ["path"] }, bin)?.path?.value).toBe("assets/logo.png");
    expect(editorFill({ action: "editor.write.v1", fields: ["path", "content"] }, bin)).toBeNull();
  });
  it("fills nothing for a draft, no tab, the undo, another action or no path asked", () => {
    expect(editorFill({ action: "editor.write.v1", fields: ["path"] }, { ...ctx, active: "draft:1234" })).toBeNull();
    expect(editorFill({ action: "editor.write.v1", fields: ["path"] }, { ...ctx, active: null })).toBeNull();
    expect(editorFill({ action: "editor.write.v1", fields: ["path"] }, { ...ctx, active: "gone.ts" })).toBeNull();
    expect(editorFill({ action: "editor.write.undo.v1", fields: ["path", "id"] }, ctx)).toBeNull();
    expect(editorFill({ action: "editor.files.recent.v1", fields: ["path"] }, ctx)).toBeNull();
    expect(editorFill({ action: "editor.write.v1", fields: ["content"] }, ctx)).toBeNull();
  });
  it("fills nothing for a path that is not workspace-relative or has hidden characters", () => {
    const one = (path: string): Ctx => ({ tabs: [{ path, name: "x", kind: "text" }], active: path });
    expect(editorFill({ action: "editor.read.v1", fields: ["path"] }, one("/etc/hosts"))).toBeNull();
    expect(editorFill({ action: "editor.read.v1", fields: ["path"] }, one("a​b.ts"))).toBeNull();
  });
});

describe("useBarFill", () => {
  let root: HTMLElement | null = null;
  afterEach(() => { if (root) { act(() => render(null, root as HTMLElement)); root.remove(); root = null; } });
  it("answers with the tab in front when the bar asks, and stops when it goes", () => {
    let handler: ((req: Ask) => unknown) | null = null;
    const off = vi.fn();
    const bar = { onFill: (h: (req: Ask) => unknown) => { handler = h; return off; } };
    function Probe({ active }: { active: string | null }) { useBarFill(() => ({ ...ctx, active }), bar as never); return null; }
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(<Probe active="src/queue.ts" />, root as HTMLElement));
    const ask = (): unknown => (handler as unknown as (req: Ask) => unknown)({ action: "editor.write.v1", fields: ["path", "content"] });
    expect(ask()).toEqual({ path: { value: "src/queue.ts", label: "“queue.ts”, the file open in this pane" } });
    act(() => render(<Probe active={null} />, root as HTMLElement));
    expect(ask()).toBeNull();
    act(() => render(null, root as HTMLElement));
    expect(off).toHaveBeenCalledTimes(1);
  });
});

describe("the manifest", () => {
  // The shell asks only for one of the pane's own actions that changes nothing outside the app, and only for a plain empty
  // field with no default (paneFill.ts `paneFillAsk`), so every action this fills must be one the bar would ask about.
  const manifest = manifestJson as unknown as { actions: { id: string; sideEffect: string; input?: { properties?: Record<string, { type?: string; default?: unknown }> } }[] };
  it.each([["editor.open.v1", "path"], ["editor.read.v1", "path"], ["editor.write.v1", "path"]])("%s is one the bar asks about, for %s", (id, key) => {
    const a = manifest.actions.find((x) => x.id === id);
    expect(a?.sideEffect === "none" || a?.sideEffect === "local").toBe(true);
    const p = a?.input?.properties?.[key];
    expect(p?.type).toBe("string");
    expect(p?.default).toBeUndefined();
  });
});
