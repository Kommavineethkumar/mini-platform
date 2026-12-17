// @vitest-environment happy-dom
// The Files tab's small toolbar: Collapse all closes every open folder; Refresh reads the workspace again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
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
