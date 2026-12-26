// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilesTree, treeEntries } from "../src/ui/FilesTree";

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
    const folder = (root.querySelector('[aria-expanded="false"]') as HTMLButtonElement);
    await act(() => { folder.click(); });
    await settle();
    expect(f.listed).toEqual(["", "src"]);
    expect(rows()).toEqual(["src", "main.ts", "README.md"]);
    await act(() => { [...root.querySelectorAll<HTMLButtonElement>(".ag-tree-file")].find((b) => b.textContent === "main.ts")?.click(); });
    expect(f.opened).toHaveLength(1);
    expect(f.opened[0]).toMatchObject({ view: "main", params: { path: "src/main.ts" } });
  });

  it("says Files is not installed, with the way to Library, when no app answers the listing", async () => {
    const opened = vi.fn();
    const invoke = async () => { throw Object.assign(new Error("No installed app provides files.list.v1 here."), { code: "not_found" }); };
    await act(() => { render(<FilesTree c={{ mini: { invoke, ui: { openView: opened } } } as never} />, root); });
    await settle();
    expect(root.textContent).toContain("Files is not installed");
    expect(root.textContent).not.toContain("files.list");
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Open Library")?.click(); });
    expect(opened).toHaveBeenCalledWith({ app: "core", view: "library" });
  });

  it("reloads the Inspector's files and cannot open an old row after a workspace switch", async () => {
    const opened = vi.fn();
    const listeners = new Set<() => void>();
    const context = { workspace: "local:one" };
    const list = vi.fn(async () => ok([{ name: context.workspace === "local:one" ? "first.txt" : "second.txt", kind: "file" }]));
    const c = { mini: { context, invoke: list, ui: { openView: opened }, on: (_event: string, fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    } } } as never;
    await act(() => render(<FilesTree c={c} />, root));
    await settle();
    const old = root.querySelector<HTMLButtonElement>(".ag-tree-file");
    if (!old) throw new Error("Missing initial workspace row");
    await act(() => {
      context.workspace = "local:two";
      for (const tell of listeners) tell();
      old.click();
    });
    expect(opened).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(rows()).toEqual(["second.txt"]));
    expect(list).toHaveBeenCalledTimes(2);
    const current = root.querySelector<HTMLButtonElement>(".ag-tree-file");
    await act(() => { current?.click(); });
    expect(opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { path: "second.txt" } }));
  });

  it("cannot open a retained row after the Inspector closes or swaps controllers", async () => {
    const first = fake({ "": ok([{ name: "first.txt", kind: "file" }]) });
    const next = fake({ "": ok([{ name: "replacement.txt", kind: "file" }]) });
    await act(() => render(<FilesTree c={first.c} />, root));
    await settle();
    const old = root.querySelector<HTMLButtonElement>(".ag-tree-file");
    if (!old) throw new Error("Missing initial Inspector row");
    await act(() => {
      render(<FilesTree c={next.c} />, root);
      old.click();
    });
    expect(first.opened).toEqual([]);
    expect(next.opened).toEqual([]);
    await settle();
    const current = root.querySelector<HTMLButtonElement>(".ag-tree-file");
    if (current?.textContent !== "replacement.txt") throw new Error("Missing replacement row");
    await act(() => {
      render(null, root);
      current.click();
    });
    expect(next.opened).toEqual([]);
  });

  it("says why when the listing is refused, and asks again on Retry", async () => {
    const f = fake({});
    await act(() => { render(<FilesTree c={f.c} />, root); });
    await settle();
    expect((root.querySelector('[role="alert"]') as HTMLElement).textContent).toContain("Not allowed here.");
    await act(() => { (root.querySelector('[role="alert"] button') as HTMLButtonElement).click(); });
    await settle();
    expect(f.listed).toEqual(["", ""]);
  });

  it.each(["root", "nested"] as const)("keeps keyboard focus in the %s file listing when Retry removes its button", async (level) => {
    const path = level === "root" ? "" : "src";
    const tree: Record<string, unknown> = level === "root" ? {} : { "": ok([{ name: "src", kind: "dir" }]) };
    const f = fake(tree);
    await act(() => { render(<FilesTree c={f.c} />, root); });
    await settle();
    const owner = root.querySelector<HTMLElement>(level === "root" ? '[aria-label="Workspace files"]' : ".ag-tree-row");
    if (!owner) throw new Error("Missing the listing's focus owner");
    if (level === "nested") {
      await act(() => owner.click());
      await settle();
    }
    const retry = root.querySelector<HTMLButtonElement>('[role="alert"] button');
    if (!retry) throw new Error("Missing Retry");
    let finish!: (output: unknown) => void;
    tree[path] = new Promise<unknown>(resolve => { finish = resolve; });

    retry.focus();
    await act(() => retry.click());
    expect(root.textContent).toContain("Loading…");
    expect(document.activeElement === owner).toBe(true);
    expect(f.listed).toEqual(level === "root" ? ["", ""] : ["", "src", "src"]);

    const elsewhere = document.body.appendChild(document.createElement("button"));
    try {
      elsewhere.focus();
      await act(async () => { finish(ok([{ name: "notes.txt", kind: "file" }])); });
      await vi.waitFor(() => expect(rows()).toContain("notes.txt"));
      expect(document.activeElement).toBe(elsewhere);
      expect(f.opened).toEqual([]);
    } finally {
      finish(ok([]));
      elsewhere.remove();
    }
  });

  it("says so for an empty folder", async () => {
    const f = fake({ "": ok([]) });
    await act(() => { render(<FilesTree c={f.c} />, root); });
    await settle();
    expect(root.textContent).toContain("Empty folder.");
  });
});
