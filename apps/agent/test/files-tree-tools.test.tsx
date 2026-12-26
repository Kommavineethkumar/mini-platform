// @vitest-environment happy-dom
// The Files tab's small toolbar: Collapse all closes every open folder; Refresh reads the workspace again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilesTree } from "../src/ui/FilesTree";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const rows = () => [...root.querySelectorAll(".ag-tree-row")].map((r) => r.textContent);
const ok = (entries: unknown[]) => ({ status: "ok", output: { entries } });

it("collapses every folder and refreshes the listing", async () => {
  const listed: string[] = [];
  const tree: Record<string, unknown> = { "": ok([{ name: "src", kind: "dir" }]), src: ok([{ name: "lib", kind: "dir" }]), "src/lib": ok([{ name: "a.ts", kind: "file" }]) };
  const c = { mini: { invoke: async (_: string, i: { path?: string }) => { listed.push(i.path ?? ""); return tree[i.path ?? ""]; } } } as never;
  await act(() => { render(<FilesTree c={c} />, root); });
  await settle();
  await act(() => { root.querySelector<HTMLButtonElement>('[aria-expanded="false"]')?.click(); });
  await settle();
  await act(() => { root.querySelector<HTMLButtonElement>('[aria-expanded="false"]')?.click(); });
  await settle();
  expect(rows()).toEqual(["src", "lib", "a.ts"]);
  await act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Collapse all folders"]')?.click(); });
  expect(rows()).toEqual(["src"]);
  const before = listed.length;
  await act(() => { root.querySelector<HTMLButtonElement>('[aria-label="Refresh files"]')?.click(); });
  await settle();
  expect(listed.length).toBe(before + 1);
  expect(rows()).toEqual(["src"]);
});

it("moves between rows with the arrow keys", async () => {
  const tree: Record<string, unknown> = { "": ok([{ name: "src", kind: "dir" }, { name: "a.md", kind: "file" }, { name: "b.md", kind: "file" }]) };
  const c = { mini: { invoke: async (_: string, i: { path?: string }) => tree[i.path ?? ""] } } as never;
  await act(() => { render(<FilesTree c={c} />, root); });
  await settle();
  const box = root.querySelector<HTMLElement>(".ag-tree");
  const key = (k: string) => act(() => { (document.activeElement ?? box)?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
  box?.focus();
  await key("ArrowDown");
  expect(document.activeElement?.textContent).toBe("src");
  await key("ArrowDown");
  expect(document.activeElement?.textContent).toBe("a.md");
  await key("End");
  expect(document.activeElement?.textContent).toBe("b.md");
  await key("ArrowUp");
  expect(document.activeElement?.textContent).toBe("a.md");
});

it("moves between direct parents and children using Left and Right without opening a file", async () => {
  const listed: string[] = [], opened: unknown[] = [];
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>(resolve => { finish = resolve; });
  const tree: Record<string, unknown> = {
    "": ok([{ name: "src", kind: "dir" }, { name: "root.md", kind: "file" }]),
    src: ok([{ name: "lib", kind: "dir" }, { name: "src.md", kind: "file" }]),
    "src/lib": pending,
  };
  const c = { mini: {
    invoke: async (_: string, i: { path?: string }) => { const path = i.path ?? ""; listed.push(path); return tree[path]; },
    ui: { openView: (spec: unknown) => { opened.push(spec); } },
  } } as never;
  const row = (text: string) => [...root.querySelectorAll<HTMLButtonElement>(".ag-tree-row")].find(r => r.textContent === text);
  const key = async (k: string) => {
    const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    await act(() => { document.activeElement?.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  try {
    await act(() => { render(<FilesTree c={c} />, root); });
    await settle();
    const src = row("src");
    if (!src) throw new Error("Missing src root");
    src.focus();
    expect(await key("ArrowLeft")).toBe(false);
    expect(await key("ArrowRight")).toBe(true);
    await settle();
    const lib = row("lib");
    if (!lib) throw new Error("Missing direct child lib");
    expect(document.activeElement).toBe(src);
    expect(await key("ArrowRight")).toBe(true);
    expect(document.activeElement).toBe(lib);
    expect(await key("ArrowLeft")).toBe(true);
    expect(document.activeElement).toBe(src);
    lib.focus();
    expect(await key("ArrowRight")).toBe(true);
    expect(await key("ArrowRight")).toBe(false);
    expect(document.activeElement).toBe(lib);
    await act(() => { finish(ok([{ name: "child.md", kind: "file" }])); });
    await vi.waitFor(() => expect(row("child.md")).toBeDefined());
    expect(document.activeElement).toBe(lib);
    expect(await key("ArrowRight")).toBe(true);
    expect(document.activeElement).toBe(row("child.md"));
    expect(await key("ArrowLeft")).toBe(true);
    expect(document.activeElement).toBe(lib);
    expect(await key("ArrowLeft")).toBe(true);
    expect(lib.getAttribute("aria-expanded")).toBe("false");
    expect(await key("ArrowLeft")).toBe(true);
    expect(document.activeElement).toBe(src);
    expect(listed).toEqual(["", "src", "src/lib"]);
    expect(opened).toEqual([]);
  } finally { finish(ok([])); }
});

it.each([["workspace shortcut", { ctrlKey: true }], ["IME", { isComposing: true }]] as const)("leaves %s arrows alone in the files tree", async (_label, options) => {
  const listed: string[] = [];
  const c = { mini: { invoke: async (_: string, i: { path?: string }) => { listed.push(i.path ?? ""); return ok([{ name: "src", kind: "dir" }]); } } } as never;
  await act(() => { render(<FilesTree c={c} />, root); });
  await settle();
  const src = root.querySelector<HTMLButtonElement>(".ag-tree-row");
  if (!src) throw new Error("Missing src root");
  src.focus();
  const event = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, ...options });
  await act(() => { src.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(false);
  expect(src.getAttribute("aria-expanded")).toBe("false");
  expect(listed).toEqual([""]);
});
