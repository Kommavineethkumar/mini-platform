// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilesTree, treeEntries } from "../src/ui/FilesTree";

/** The value, or a clear failure when the test setup did not produce it. */
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Expected ${what}`);
  return v;
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const rows = () => [...root.querySelectorAll(".ag-tree-row")].map((r) => r.textContent);

function fake(tree: Record<string, unknown>) {
  const listed: string[] = [];
  const opened: unknown[] = [];
  const mini = {
    invoke: async (action: string, input: { path?: string }) => {
      expect(action).toBe("files.list.v1");
      const path = input.path ?? "";
      listed.push(path);
      return tree[path] ?? { status: "denied", error: { message: "Not allowed here." } };
    },
    ui: { openView: (spec: unknown) => { opened.push(spec); } },
  };
  return { c: { mini } as never, listed, opened };
}
const ok = (entries: unknown[]) => ({ status: "ok", output: { path: "", entries } });

describe("the inspector's Files tab", () => {
  it("reads a listing as folders first, then files, by name, and drops what is not an entry", () => {
    expect(treeEntries({ entries: [{ name: "b.ts", kind: "file" }, { name: "src", kind: "dir" }, { name: "a.ts", kind: "file" }, { name: "x/y", kind: "file" }, { kind: "file" }, 3] }))
      .toEqual([{ name: "src", dir: true }, { name: "a.ts", dir: false }, { name: "b.ts", dir: false }]);
    expect(treeEntries({})).toBeNull();
  });

  it("lists the workspace, opens a folder in place and a file in Editor", async () => {
    const f = fake({ "": ok([{ name: "src", kind: "dir" }, { name: "README.md", kind: "file" }]), src: ok([{ name: "main.ts", kind: "file" }]) });
    await act(() => { render(<FilesTree c={f.c} />, root); });
    await settle();
    expect(rows()).toEqual(["src", "README.md"]);
    expect(f.listed).toEqual([""]);
    const folder = must(root.querySelector<HTMLButtonElement>('[aria-expanded="false"]'), "the closed folder");
    await act(() => { folder.click(); });
    await settle();
    expect(f.listed).toEqual(["", "src"]);
    expect(rows()).toEqual(["src", "main.ts", "README.md"]);
    await act(() => { must([...root.querySelectorAll<HTMLButtonElement>(".ag-tree-file")].find((b) => b.textContent === "main.ts"), "the main.ts row").click(); });
    expect(f.opened).toHaveLength(1);
    expect(f.opened[0]).toMatchObject({ view: "main", params: { path: "src/main.ts" } });
  });

  it("says why when the listing is refused, and asks again on Retry", async () => {
    const f = fake({});
    await act(() => { render(<FilesTree c={f.c} />, root); });
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Not allowed here.");
    await act(() => { must(root.querySelector<HTMLButtonElement>('[role="alert"] button'), "the Retry button").click(); });
    await settle();
    expect(f.listed).toEqual(["", ""]);
  });

  it("says so for an empty folder", async () => {
    const f = fake({ "": ok([]) });
    await act(() => { render(<FilesTree c={f.c} />, root); });
    await settle();
    expect(root.textContent).toContain("Empty folder.");
  });
});
