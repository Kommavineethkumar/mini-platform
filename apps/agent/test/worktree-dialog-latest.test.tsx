// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { WorktreeDialog } from "../src/ui/WorktreeDialog";
import { FolderWatch } from "../src/ui/accessTaken";
import type { Controller } from "../src/ui/controller";

it.each(["latest", "invalid", "cancel"] as const)("keeps the %s worktree choice when the form has not repainted", async action => {
  const root = document.body.appendChild(document.createElement("div"));
  const make = vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("fixture-thread");
  const close = vi.fn();
  const c = {
    newWorktreeThread: make,
    gitBranches: vi.fn<Controller["gitBranches"]>().mockResolvedValue({ branches: [], current: "main" }),
  };
  try {
    await act(() => render(<WorktreeDialog c={c} onClose={close} />, root));
    const form = root.querySelector("form") as HTMLFormElement;
    const fields = form.querySelectorAll("input");
    const title = fields[0] as HTMLInputElement;
    const branch = fields[1] as HTMLInputElement;
    const base = fields[2] as HTMLInputElement;
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label) as HTMLButtonElement;
    const type = (field: HTMLInputElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => type(title, "Old title"));
    await act(async () => {
      type(title, "Current title");
      type(branch, action === "invalid" ? "letters with spaces" : "mini/current");
      type(base, "review~1");
      if (action === "cancel") button("Cancel").click();
      else if (action === "latest") button("Make thread").click();
      submit();
    });
    if (action === "latest") {
      expect(make).toHaveBeenCalledExactlyOnceWith({ title: "Current title", branch: "mini/current", base: "review~1" });
      expect(close).toHaveBeenCalledTimes(1);
    } else {
      expect(make).not.toHaveBeenCalled();
      if (action === "cancel") expect(close).toHaveBeenCalledTimes(1);
      else {
        expect(close).not.toHaveBeenCalled();
        expect(root.querySelector('[role="alert"]')?.textContent).toContain("Use letters");
      }
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("waits for composed title text before creating a worktree thread", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const make = vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("fixture-thread");
  const c = {
    newWorktreeThread: make,
    gitBranches: vi.fn<Controller["gitBranches"]>().mockResolvedValue({ branches: [], current: "main" }),
  };
  try {
    await act(() => render(<WorktreeDialog c={c} onClose={vi.fn()} />, root));
    const form = root.querySelector("form");
    const title = form?.querySelector("input");
    if (!form || !title) throw new Error("Missing worktree thread form or title");
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const type = (value: string) => {
      title.value = value;
      title.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => {
      title.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("hennkou");
      submit();
    });
    expect(make).not.toHaveBeenCalled();
    await act(async () => {
      type("変更");
      title.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "変更" }));
      submit();
    });
    expect(make).toHaveBeenCalledExactlyOnceWith({ title: "変更" });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["rejection", "synchronous refusal"] as const)("recovers the base branch picker after %s without changing the draft", async failure => {
  const root = document.body.appendChild(document.createElement("div"));
  const make = vi.fn<Controller["newWorktreeThread"]>();
  const branches = vi.fn<Controller["gitBranches"]>();
  if (failure === "rejection") branches.mockRejectedValueOnce(new Error("Branch list briefly unavailable"));
  else branches.mockImplementationOnce(() => { throw new Error("Git not ready"); });
  branches.mockResolvedValueOnce({ current: "main", branches: [
    { name: "team/review", head: "sha", upstream: null, current: false, remote: false, at: 1, subject: "Fixture" },
  ] });
  try {
    await act(async () => { render(<WorktreeDialog c={{ gitBranches: branches, newWorktreeThread: make }} onClose={vi.fn()} />, root); });
    await vi.waitFor(() => expect(branches).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not list base branches."));
    const base = root.querySelector<HTMLSelectElement>('select[aria-label="Base branch"]')!;
    const [title, branch, start] = root.querySelectorAll<HTMLInputElement>("form input");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry branch list");
    expect(base.disabled).toBe(true);
    expect(start.disabled).toBe(false);
    expect(retry?.type).toBe("button");
    await act(() => {
      for (const [field, value] of [[title, "Finish the notes"], [branch, "mini/notes"], [start, "review~2"]] as const) {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => { retry?.click(); });
    expect(branches).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect([...base.options].map(x => x.value)).toContain("team/review"));
    expect(base.disabled).toBe(false);
    expect([title.value, branch.value, start.value]).toEqual(["Finish the notes", "mini/notes", "review~2"]);
    expect(root.textContent).not.toContain("Could not list base branches.");
    expect(make).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

function branchResult(...names: string[]): Awaited<ReturnType<Controller["gitBranches"]>> {
  return { current: "main", branches: names.map(name => ({
    name, head: "fixture", upstream: null, current: false, remote: false, at: 1, subject: "Fixture",
  })) };
}

function heldBranchList() {
  let resolve!: (value: ReturnType<typeof branchResult>) => void;
  const promise = new Promise<ReturnType<typeof branchResult>>(done => { resolve = done; });
  return { promise, resolve };
}

it.each(["listed choice", "implicit current branch", "typed revision"] as const)(
  "reviews the base for a mounted workspace move: %s", async choice => {
    const root = document.body.appendChild(document.createElement("div"));
    const old = heldBranchList();
    const next = heldBranchList();
    const mini = { context: { workspace: "first" } } as Controller["mini"];
    const folder = new FolderWatch(() => mini.context.workspace);
    const make = vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("fixture-thread");
    const branches = vi.fn<Controller["gitBranches"]>()
      .mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const c = { mini, gitBranches: branches, newWorktreeThread: make, watchFolder: folder.watch.bind(folder) };
    const close = vi.fn();
    try {
      await act(async () => { render(<WorktreeDialog c={c} onClose={close} />, root); });
      await vi.waitFor(() => expect(branches).toHaveBeenCalledTimes(1));
      const form = root.querySelector("form")!;
      const [title, branch, start] = form.querySelectorAll<HTMLInputElement>("input");
      const picker = form.querySelector<HTMLSelectElement>('select[aria-label="Base branch"]')!;
      const makeButton = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Make thread")!;
      const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      const pick = (value: string) => {
        picker.value = value;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const enter = (field: HTMLInputElement, value: string) => {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const options = () => [...picker.options].map(x => x.value);
      await act(() => {
        enter(title, "Review workspace changes");
        enter(branch, "mini/workspace-review");
        if (choice === "typed revision") enter(start, "team/shared");
      });
      if (choice === "listed choice") {
        await act(async () => { old.resolve(branchResult("team/shared", "old-only")); await old.promise; });
        await vi.waitFor(() => expect(options()).toContain("old-only"));
        await act(() => pick("team/shared"));
        expect(start.value).toBe("team/shared");
      }
      await act(() => {
        mini.context.workspace = "second";
        folder.moved();
        if (choice !== "typed revision") {
          pick("team/shared");
          submit();
        }
      });
      expect(make).not.toHaveBeenCalled(); // Old form and branch handlers cannot act before repaint.
      const preserved = choice === "typed revision" ? "team/shared" : "";
      expect([title.value, branch.value, start.value]).toEqual(["Review workspace changes", "mini/workspace-review", preserved]);
      expect(options()).not.toContain("old-only");
      if (choice !== "typed revision") {
        expect(makeButton().disabled).toBe(true);
        await act(() => { submit(); });
        expect(make).not.toHaveBeenCalled();
      }
      await vi.waitFor(() => expect(branches).toHaveBeenCalledTimes(2));
      await act(async () => { next.resolve(branchResult("team/shared", "new-only")); await next.promise; });
      await vi.waitFor(() => expect(options()).toContain("new-only"));
      await act(async () => { old.resolve(branchResult("old-only")); await old.promise; });
      expect(options()).not.toContain("old-only");
      expect(options()).toContain("new-only");
      await act(() => folder.moved());
      expect(branches).toHaveBeenCalledTimes(2); // A context word without another workspace is not a move.
      if (choice !== "typed revision") {
        expect(start.value).toBe("");
        expect(makeButton().disabled).toBe(true);
      }
      if (choice === "listed choice") await act(() => pick("team/shared"));
      if (choice === "implicit current branch") await act(() => pick(""));
      expect(makeButton().disabled).toBe(false);
      await act(async () => makeButton().click());
      expect(make).toHaveBeenCalledExactlyOnceWith({ title: "Review workspace changes", branch: "mini/workspace-review",
        ...(choice === "implicit current branch" ? {} : { base: "team/shared" }) });
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      old.resolve(branchResult());
      next.resolve(branchResult());
      await act(() => render(null, root));
      root.remove();
    }
  },
);
