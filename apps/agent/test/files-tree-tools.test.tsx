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
