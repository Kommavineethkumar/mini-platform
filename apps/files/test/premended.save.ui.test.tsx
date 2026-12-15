// @vitest-environment happy-dom
// Pre-mended in Files (settings.html#premended, STA-17): with the shell's word that the lab is on, a save that failed is the
// three-part card in place of the red line; its one button runs only on a press, and the checkpoint is named only when one
// with the opened version exists. With the lab off the line is today's. The real App against a mocked api, as ui.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { contentHash } from "../src/core";

const must = <T,>(v: T | null | undefined, what = "a value"): T => {
  if (v == null) throw new Error(`expected ${what}`);
  return v;
};

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => ({ path: "", entries: [{ path: "README.md", name: "README.md", kind: "file", size: 9, mtime: 1, hidden: false, blocked: false }] })),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async (): Promise<{ path?: string; preview: Record<string, unknown>; revision?: string }> => ({ path: "README.md", preview: { kind: "markdown", content: "# Welcome", outline: ["Welcome"], size: 9 }, revision: contentHash("# Welcome") })),
  checkpoints: vi.fn(async (_path?: string) => ({ checkpoints: [] as unknown[] })), search: vi.fn(async () => ({ results: [] })),
  diff: vi.fn(), restore: vi.fn(), createCheckpoint: vi.fn(async () => ({})),
  write: vi.fn(),
  create: vi.fn(async (path: string) => ({ path, bytes: 0 })),
  rename: vi.fn(async (path: string, name: string) => ({ path: name, from: path })),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({ toast: vi.fn(), context: { workspace: "ws-pm" } }));
vi.mock("@mini/sdk", () => ({ mini: { context: sdk.context, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, ui: { setTitle: () => {}, toast: sdk.toast }, intents: { send: vi.fn() } } }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;

let App: typeof import("../src/App").App;
let premended: typeof import("../src/premended");
let root: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const coded = (code: string, message: string) => Object.assign(new Error(message), { code });
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name) ?? null;
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name} button`); await act(async () => { b.click(); }); await flush(); };
const card = () => root.querySelector<HTMLElement>(".files-save-fail");
const fact = (n: 1 | 2 | 3) => card()?.querySelector(`.mini-fail-fact[data-step="${n}"] dd`)?.textContent;

async function editAndSave(text = "# Mine") {
  await press("Edit");
  const area = root.querySelector<HTMLTextAreaElement>("textarea"); if (!area) throw new Error("no textarea");
  await act(async () => { area.value = text; area.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Save file");
}

beforeEach(async () => {
  vi.resetModules();
  sdk.context.workspace = "ws-pm";
  ({ App } = await import("../src/App"));
  premended = await import("../src/premended");
  apiMocks.write.mockReset(); apiMocks.checkpoints.mockReset().mockResolvedValue({ checkpoints: [] }); sdk.toast.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); act(() => premended.setPremended(false)); });

describe("a failed save in Files", () => {
  it("keeps today's red line with the lab off", async () => {
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device (os error 28)"));
    await editAndSave();
    expect(card()).toBeNull();
    expect(root.querySelector(".preview-column .error-note")?.textContent).toContain("No space left on device");
    expect(button("Compare with disk")).toBeTruthy();
    expect(apiMocks.checkpoints).not.toHaveBeenCalledWith("README.md");
  });

  it.each([false, true])("does not carry a discarded draft's save failure into the next edit (recovery card: %s)", async enabled => {
    act(() => premended.setPremended(enabled));
    const message = "The file changed since you opened it. Compare before saving.";
    apiMocks.write.mockRejectedValueOnce(coded("conflict", message));
    await editAndSave("# Old draft");
    const failure = () => root.querySelector(".preview-column .files-save-fail, .preview-column .error-note");
    expect(failure()).not.toBeNull();
    await press("Cancel");
    await press("Keep editing");
    expect(failure()).not.toBeNull();
    expect(root.querySelector("textarea")?.value).toBe("# Old draft");
    await press("Cancel");
    await press("Discard changes");
    expect(root.querySelector("textarea")).toBeNull();
    await press("Edit");
    expect(root.querySelector("textarea")?.value).toBe("# Welcome");
    expect(failure()).toBeNull();
    expect(button("Compare with disk")).toBeNull();
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# Old draft", contentHash("# Welcome"));
  });

  it.each(["refused", "unconfirmed"] as const)("keeps a new Files draft clear of an earlier save failure (%s)", async outcome => {
    act(() => premended.setPremended(true));
    let finish!: (reply: { path: string; bytes: number; revision: string }) => void;
    let refuse!: (error: Error) => void;
    const held = new Promise<{ path: string; bytes: number; revision: string }>((resolve, reject) => {
      finish = resolve;
      refuse = reject;
    });
    apiMocks.write.mockReturnValueOnce(held);
    try {
      await editAndSave("# Discarded draft");
      expect(apiMocks.write).toHaveBeenCalledTimes(1);
      await press("Cancel");
      await press("Discard changes");
      await press("Edit");
      const draft = root.querySelector<HTMLTextAreaElement>("textarea")!;
      await act(() => {
        draft.value = "# New draft";
        draft.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        if (outcome === "refused") refuse(coded("conflict", "Earlier save was refused"));
        else finish({ path: "unconfirmed.md", bytes: 0, revision: "" });
        await held.catch(() => {});
      });
      expect(root.querySelector(".preview-column .files-save-fail, .preview-column .error-note")).toBeNull();
      expect(draft.value).toBe("# New draft");
      expect(button("Save file")?.disabled).toBe(false);
      expect(apiMocks.checkpoints).not.toHaveBeenCalledWith("README.md");
      expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# Discarded draft", contentHash("# Welcome"));
    } finally {
      await act(async () => {
        finish({ path: "unconfirmed.md", bytes: 0, revision: "" });
        await held.catch(() => {});
      });
    }
  });

  it("with the lab on, a full disk is the three-part card, names the checkpoint and compares the possibly incomplete copy without resaving", async () => {
    act(() => premended.setPremended(true));
    apiMocks.checkpoints.mockResolvedValue({ checkpoints: [{ id: "cp_1", path: "README.md", hash: contentHash("# Welcome"), contentKey: "k", size: 9, createdAt: 1, label: "Before write" }] });
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device (os error 28)"));
    await editAndSave();
    expect(card()?.dataset.failure).toBe("full");
    expect(card()?.textContent).toContain("Files could not save README.md");
    expect(fact(1)).toContain("may now be incomplete");
    expect(fact(2)).toBe("Your edits are still open here. Files has a checkpoint of README.md as you opened it, under Checkpoints.");
    expect(fact(3)).toBe("Compare with disk before deciding how to recover. Your draft stays open.");
    expect(root.querySelector(".preview-column .error-note")).toBeNull();
    expect(apiMocks.write).toHaveBeenCalledTimes(1);
    expect(button("Try again")).toBeNull();
    const readCount = apiMocks.read.mock.calls.length;
    apiMocks.read.mockResolvedValueOnce({ path: "README.md", preview: { kind:"markdown", content:"# Pa", size:4 }, revision:contentHash("# Pa") });
    await press("Compare with disk");
    expect(apiMocks.read).toHaveBeenCalledTimes(readCount + 1);
    expect(root.querySelector('[aria-label="Disk comparison"]')?.textContent).toContain("+# Pa");
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# Mine", contentHash("# Welcome"));
    expect(root.querySelector("textarea")?.value).toBe("# Mine");
  });

  it("shows failed-save recovery before an optional checkpoint lookup finishes", async () => {
    act(() => premended.setPremended(true));
    let finish!: (reply: { checkpoints: unknown[] }) => void;
    const hold = new Promise<{ checkpoints: unknown[] }>(resolve => { finish = resolve; });
    apiMocks.checkpoints.mockReturnValueOnce(hold);
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device (os error 28)"));
    try {
      await editAndSave();
      expect(apiMocks.checkpoints).toHaveBeenCalledExactlyOnceWith("README.md");
      expect(card()?.dataset.failure).toBe("full");
      expect(fact(2)).toBe("Your edits are still open here.");
      expect(button("Save file")?.disabled).toBe(false);
      apiMocks.read.mockResolvedValueOnce({ path: "README.md", preview: { kind: "markdown", content: "# Pa", size: 4 }, revision: contentHash("# Pa") });
      await press("Compare with disk");
      expect(root.querySelector('[aria-label="Disk comparison"]')?.textContent).toContain("+# Pa");
      expect(root.querySelector("textarea")?.value).toBe("# Mine");
      const reply = { checkpoints: [{ id: "cp_1", path: "README.md", hash: contentHash("# Welcome"), contentKey: "k", size: 9, createdAt: 1, label: "Before write" }] };
      await act(async () => { finish(reply); await hold; });
      await vi.waitFor(() => expect(fact(2)).toContain("Files has a checkpoint"));
      expect(apiMocks.write).toHaveBeenCalledTimes(1);
    } finally { finish({ checkpoints: [] }); }
  });

  it("does not compare another file after a save failure", async () => {
    act(() => premended.setPremended(true));
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device (os error 28)"));
    await editAndSave();
    apiMocks.read.mockResolvedValueOnce({ path: "Elsewhere.md", preview: { kind: "markdown", content: "# Other file", size: 12 }, revision: contentHash("# Other file") });
    await press("Compare with disk");
    const comparison = () => root.querySelector('[aria-label="Disk comparison"]')?.textContent;
    expect(comparison()).toContain("Files could not verify this disk comparison.");
    expect(comparison()).not.toContain("Other file");
    await press("Close comparison");
    apiMocks.read.mockResolvedValueOnce({ path: "README.md", preview: { kind: "markdown", content: "# Current disk", size: 14 }, revision: contentHash("# Current disk") });
    await press("Compare with disk");
    expect(comparison()).toContain("+# Current disk");
    expect(root.querySelector("textarea")?.value).toBe("# Mine");
    expect(apiMocks.write).toHaveBeenCalledTimes(1);
  });

  it.each(["missing", "different", "binary"] as const)("requires a matching disk revision for a text comparison (%s)", async state => {
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device"));
    const draft = "# Work still in progress";
    await editAndSave(draft);
    const editor = root.querySelector("textarea");
    const text = "# Disk version fixture";
    apiMocks.read.mockResolvedValueOnce({
      path: "README.md",
      preview: state === "binary" ? { kind: "binary", summary: "Binary file" } : { kind: "markdown", content: text },
      revision: state === "different" ? contentHash("# Different bytes") : undefined,
    });
    await press("Compare with disk");
    const panel = root.querySelector('[role="dialog"][aria-label="Compare with disk"]');
    if (state === "binary") {
      expect(panel?.textContent).toContain("The current file is not readable as text.");
      expect(button("Retry comparison")).toBeNull();
    } else {
      expect(panel?.textContent).toContain("Files could not verify this disk comparison.");
      expect(panel?.textContent).not.toContain(text);
      const reads = apiMocks.read.mock.calls.length;
      apiMocks.read.mockResolvedValueOnce({ path: "README.md", preview: { kind: "markdown", content: text }, revision: contentHash(text) });
      await press("Retry comparison");
      expect(panel?.querySelector('[aria-label="Disk comparison"]')?.textContent).toContain(`+${text}`);
      expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["README.md", { trackRecent:false }]]);
    }
    expect(root.querySelector("textarea")).toBe(editor);
    expect(editor?.value).toBe(draft);
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", draft, contentHash("# Welcome"));
  });

  it("retries a failed disk read in the same comparison without changing or saving the draft", async () => {
    act(() => premended.setPremended(true));
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device"));
    await editAndSave("# Private draft");
    apiMocks.read.mockRejectedValueOnce(new Error("Disk read timed out"));
    await press("Compare with disk");
    const comparison = root.querySelector('[role="dialog"][aria-label="Compare with disk"]');
    expect(comparison?.textContent).toContain("Disk read timed out");
    const retry = button("Retry comparison");
    expect(retry).not.toBeNull();
    const previousReads = apiMocks.read.mock.calls.length;
    apiMocks.read.mockResolvedValueOnce({ path: "README.md", preview: { kind: "markdown", content: "# Current disk", size: 14 }, revision: contentHash("# Current disk") });
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(comparison?.querySelector('[aria-label="Disk comparison"]')?.textContent).toContain("+# Current disk"));
    expect(root.querySelector('[role="dialog"][aria-label="Compare with disk"]')).toBe(comparison);
    expect(apiMocks.read.mock.calls.slice(previousReads)).toEqual([["README.md", { trackRecent:false }]]);
    expect(button("Retry comparison")).toBeNull();
    expect(root.querySelector("textarea")?.value).toBe("# Private draft");
    expect(apiMocks.write).toHaveBeenCalledExactlyOnceWith("README.md", "# Private draft", contentHash("# Welcome"));
  });

  it("does not inspect another workspace after a Files save failure", async () => {
    act(() => premended.setPremended(true));
    let refuse = (_error: Error) => {};
    const held = new Promise<never>((_resolve, reject) => { refuse = reject; });
    apiMocks.write.mockImplementationOnce(() => held);
    await editAndSave("# Private unfinished save");
    expect(apiMocks.write).toHaveBeenCalledTimes(1);
    sdk.context.workspace = "different-workspace";
    await act(() => { refuse(coded("internal", "No space left on device")); });
    await flush();
    expect(apiMocks.checkpoints).not.toHaveBeenCalledWith("README.md");
    expect(card()).toBeNull();
    expect(root.querySelector("textarea")?.value).toBe("# Private unfinished save");
    expect(root.textContent).toContain("The workspace changed.");
  });

  it("names no checkpoint when none holds the opened version", async () => {
    act(() => premended.setPremended(true));
    apiMocks.checkpoints.mockResolvedValue({ checkpoints: [{ id: "cp_2", path: "README.md", hash: "0000000000000000", contentKey: "k", size: 1, createdAt: 1, label: "Old" }] });
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device"));
    await editAndSave();
    expect(fact(2)).toBe("Your edits are still open here.");
  });

  it("shows the failed save without claiming a safety checkpoint from an unreadable list", async () => {
    act(() => premended.setPremended(true));
    apiMocks.checkpoints.mockResolvedValueOnce({ checkpoints: [
      {id:"cp_1", path:"README.md", hash:contentHash("# Welcome"), contentKey:"k", label:"Before write", size:9, createdAt:1},
      null,
    ] });
    apiMocks.write.mockRejectedValueOnce(coded("internal", "No space left on device"));
    await editAndSave("# Draft worth keeping");
    expect(card()?.dataset.failure).toBe("full");
    expect(fact(2)).toBe("Your edits are still open here.");
    expect(button("Compare with disk")).toBeTruthy();
    expect(root.querySelector("textarea")?.value).toBe("# Draft worth keeping");
    expect(apiMocks.write).toHaveBeenCalledTimes(1);
    expect(apiMocks.checkpoints).toHaveBeenCalledExactlyOnceWith("README.md");
    expect(apiMocks.createCheckpoint).not.toHaveBeenCalled();
    expect(sdk.toast).not.toHaveBeenCalled();
  });

  it("a file changed on disk offers only the read-only comparison, and nothing was written", async () => {
    act(() => premended.setPremended(true));
    apiMocks.write.mockRejectedValueOnce(coded("worker_error", "The file changed since you opened it. Review the current file before saving again."));
    await editAndSave();
    expect(card()?.dataset.failure).toBe("changed");
    expect(fact(2)).toBe("Your edits are still open here. Files did not write anything to README.md.");
    expect(button("Try again")).toBeNull();
    expect(button("Save a copy")).toBeNull();
    const reads = apiMocks.read.mock.calls.length;
    await press("Compare with disk");
    expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["README.md", { trackRecent:false }]]);
    expect(apiMocks.write).toHaveBeenCalledTimes(1);
    expect(apiMocks.createCheckpoint).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Read-only snapshot");
  });

  it("a missing permission has no button and points to Settings", async () => {
    act(() => premended.setPremended(true));
    apiMocks.write.mockRejectedValueOnce(coded("capability_not_granted", "host.fs write not granted"));
    await editAndSave();
    expect(card()?.dataset.failure).toBe("appReadOnly");
    expect([...(card()?.querySelectorAll(".mini-fail-acts button") ?? [])].map((x) => x.textContent)).toEqual(["Details"]);
    expect(fact(3)).toContain("Settings › Apps");
  });

  it("a file too large to checkpoint opens Save a copy on a press, which creates nothing by itself", async () => {
    act(() => premended.setPremended(true));
    apiMocks.write.mockRejectedValueOnce(coded("worker_error", "This file is too large to checkpoint. The 1 MiB storage limit includes JSON quotes and escapes."));
    await editAndSave();
    expect(card()?.dataset.failure).toBe("checkpointTooBig");
    await press("Save a copy");
    expect(root.textContent).toContain("Create a separate file in the same folder.");
    expect(apiMocks.create).not.toHaveBeenCalled();
  });

  it.each(["wrong path", "wrong byte count", "exact receipt"] as const)("only confirms a saved draft copy for the exact receipt: %s", async receipt => {
    act(() => premended.setPremended(true));
    apiMocks.create.mockClear();
    apiMocks.write.mockRejectedValueOnce(coded("worker_error", "This file is too large to checkpoint."));
    const draft = "# Préparation";
    const bytes = new TextEncoder().encode(draft).byteLength;
    await editAndSave(draft);
    await press("Save a copy");
    const name = must(root.querySelector<HTMLInputElement>('input[aria-label="Name"]'), "the Name box");
    await act(() => { name.value = "draft.md"; name.dispatchEvent(new Event("input", { bubbles:true })); });
    const lists = apiMocks.list.mock.calls.length;
    apiMocks.create.mockResolvedValueOnce({
      path: receipt === "wrong path" ? "different.md" : "draft.md",
      bytes: receipt === "wrong byte count" ? draft.length : bytes,
    });
    await press("Create copy");
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("draft.md", draft);
    expect(root.querySelector("textarea")?.value).toBe(draft);
    if (receipt === "exact receipt") {
      expect(sdk.toast).toHaveBeenCalledWith("Saved a copy as draft.md");
      expect(button("Create copy")).toBeNull();
    } else {
      expect(sdk.toast).not.toHaveBeenCalled();
      expect(root.textContent).toContain("Files could not confirm this copy");
      expect(button("Check copy")).toBeTruthy();
      expect(apiMocks.list.mock.calls).toHaveLength(lists);
    }
  });

  it.each(["matching", "copy timed out", "different", "wrong path", "read failure", "workspace switched"] as const)(
    "checks the exact unconfirmed Files copy without creating it again: %s", async outcome => {
      act(() => premended.setPremended(true));
      apiMocks.create.mockClear();
      apiMocks.write.mockRejectedValueOnce(coded("worker_error", "This file is too large to checkpoint."));
      const draft = "# Préparation";
      const disk = outcome === "different" ? "# Other text" : draft;
      const size = new TextEncoder().encode(disk).byteLength;
      await editAndSave(draft);
      const editor = root.querySelector("textarea");
      await press("Save a copy");
      const name = must(root.querySelector<HTMLInputElement>('input[aria-label="Name"]'), "the Name box");
      await act(() => { name.value = "draft.md"; name.dispatchEvent(new Event("input", { bubbles: true })); });
      if (outcome === "copy timed out") apiMocks.create.mockRejectedValueOnce(coded("timeout", "Fixture copy reply lost"));
      else apiMocks.create.mockResolvedValueOnce({ path: "draft.md", bytes: 1 });
      const readCount = apiMocks.read.mock.calls.length, listCount = apiMocks.list.mock.calls.length;
      await press("Create copy");
      expect(apiMocks.read).toHaveBeenCalledTimes(readCount);
      expect(button("Create copy")).toBeNull();
      const check = must(button("Check copy"), "the read-only Check copy action");
      const reply = {
        path: outcome === "wrong path" ? "other.md" : "draft.md", size,
        preview: { kind: "markdown", content: disk, size },
        revision: contentHash(disk),
      };
      let finish!: (value: typeof reply) => void;
      let reject!: (error: Error) => void;
      apiMocks.read.mockImplementationOnce(() => new Promise((resolve, fail) => { finish = resolve; reject = fail; }));
      await act(() => { check.click(); check.click(); });
      expect(apiMocks.read.mock.calls.slice(readCount)).toEqual([["draft.md", { trackRecent: false }]]);
      if (outcome === "workspace switched") sdk.context.workspace = "ws-other";
      try {
        await act(async () => {
          if (outcome === "read failure") reject(coded("timeout", "Fixture unavailable"));
          else finish(reply);
        });
        const match = "The checked copy matches the text you submitted.";
        if (outcome === "matching" || outcome === "copy timed out") expect(root.textContent).toContain(match);
        else expect(root.textContent).not.toContain(match);
        if (outcome === "different") expect(root.textContent).toContain("The destination contains different text.");
        if (outcome === "wrong path" || outcome === "read failure") expect(root.textContent).toContain("Files still could not verify the copy.");
        expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("draft.md", draft);
        expect(apiMocks.list).toHaveBeenCalledTimes(listCount);
        expect(root.querySelector("textarea")).toBe(editor);
        expect(root.querySelector("textarea")?.value).toBe(draft);
        expect(name.value).toBe("draft.md");
        expect(sdk.toast).not.toHaveBeenCalled();

        if (outcome === "matching") {
          const staleCheck = must(button("Check copy"));
          await act(() => {
            name.value = "another.md";
            name.dispatchEvent(new Event("input", { bubbles: true }));
            staleCheck.click();
          });
          expect(apiMocks.create).toHaveBeenCalledTimes(1);
          expect(apiMocks.read).toHaveBeenCalledTimes(readCount + 1);
          expect(button("Create copy")).toBeTruthy();
          expect(root.textContent).not.toContain(match);
          await act(() => { name.value = "draft.md"; name.dispatchEvent(new Event("input", { bubbles: true })); });
          expect(button("Check copy")).toBeTruthy();
        }
      } finally { sdk.context.workspace = "ws-pm"; }
    }
  );

  it.each(["same editor", "new editor", "disk matches only the newer draft"] as const)(
    "scopes Files copy recovery to the attempted draft across closing the dialog (%s)", async route => {
      act(() => premended.setPremended(true));
      apiMocks.create.mockClear();
      apiMocks.write.mockRejectedValueOnce(coded("worker_error", "This file is too large to checkpoint."));
      const attempted = "# Original copy bytes", latest = "# New editor words";
      await editAndSave(attempted);
      const editor = must(root.querySelector("textarea"), "the original editor");
      await press("Save a copy");
      const name = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Name"]'), "the Name box");
      const choose = async (value: string) => {
        const field = name();
        await act(() => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
      };
      await choose("draft.md");
      apiMocks.create.mockRejectedValueOnce(coded("timeout", "Fixture copy reply lost"));
      await press("Create copy");
      expect(button("Check copy")).toBeTruthy();
      const cancelCopy = must(name().closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('button[aria-label="Close"]'), "copy close");
      await act(() => cancelCopy.click());
      if (route === "new editor") {
        await press("Cancel");
        await press("Discard changes");
        apiMocks.write.mockRejectedValueOnce(coded("worker_error", "This file is too large to checkpoint."));
        await editAndSave(latest);
        expect(root.querySelector("textarea")).not.toBe(editor);
      } else {
        await act(() => { editor.value = latest; editor.dispatchEvent(new Event("input", { bubbles: true })); });
      }
      const reads = apiMocks.read.mock.calls.length, writes = apiMocks.write.mock.calls.length, lists = apiMocks.list.mock.calls.length;
      await press("Save a copy");
      await choose("other.md");
      expect(button("Create copy")).toBeTruthy();
      await choose("draft.md");
      expect(apiMocks.read.mock.calls).toHaveLength(reads);
      if (route === "new editor") {
        expect(button("Create copy")).toBeTruthy();
        expect(button("Check copy")).toBeNull();
      } else {
        expect(button("Create copy")).toBeNull();
        const disk = route === "same editor" ? attempted : latest;
        const size = new TextEncoder().encode(disk).byteLength;
        const reply = { path: "draft.md", size, preview: { kind: "markdown", content: disk, size }, revision: contentHash(disk) };
        apiMocks.read.mockResolvedValueOnce(reply);
        await press("Check copy");
        expect(apiMocks.read.mock.calls.slice(reads)).toEqual([["draft.md", { trackRecent: false }]]);
        const match = "The checked copy matches the text you submitted.";
        if (route === "same editor") expect(root.textContent).toContain(match);
        else {
          expect(root.textContent).toContain("The destination contains different text.");
          expect(root.textContent).not.toContain(match);
        }
      }
      expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("draft.md", attempted);
      expect(apiMocks.write).toHaveBeenCalledTimes(writes);
      expect(apiMocks.list).toHaveBeenCalledTimes(lists);
      expect(root.querySelector("textarea")?.value).toBe(latest);
      expect(sdk.toast).not.toHaveBeenCalled();
    },
  );

  it("retries the current folder after creating a draft copy without interrupting the original editor", async () => {
    act(() => premended.setPremended(true));
    apiMocks.create.mockClear();
    apiMocks.write.mockRejectedValueOnce(coded("worker_error", "This file is too large to checkpoint."));
    const draft = "# Keep editing the original";
    await editAndSave(draft);
    const editor = must(root.querySelector("textarea"), "the editor");
    await press("Save a copy");
    const name = must(root.querySelector<HTMLInputElement>('input[aria-label="Name"]'), "the Name box");
    await act(() => { name.value = "draft-copy.md"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    apiMocks.create.mockResolvedValueOnce({ path: "draft-copy.md", bytes: new TextEncoder().encode(draft).byteLength });
    let fail!: (error: Error) => void;
    const refreshing = new Promise<never>((_resolve, reject) => { fail = reject; });
    apiMocks.list.mockReturnValueOnce(refreshing);
    try {
      await press("Create copy");
      expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("draft-copy.md", draft);
      expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Saved a copy as draft-copy.md");
      expect(root.textContent).not.toContain("Temporary folder listing failure");
      expect(root.querySelector("textarea")).toBe(editor);
    } finally {
      await act(async () => { fail(new Error("Temporary folder listing failure")); await refreshing.catch(() => {}); });
    }
    expect(root.textContent).toContain("Temporary folder listing failure");
    const before = apiMocks.list.mock.calls.length;
    apiMocks.list.mockResolvedValueOnce({ path: "", entries: ["README.md", "draft-copy.md"].map(path => ({
      path, name: path, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false,
    })) });
    await press("Retry folder");
    expect(root.textContent).not.toContain("Discard unsaved changes?");
    expect(apiMocks.list.mock.calls.slice(before)).toEqual([["", true]]);
    expect(root.querySelector('[role="option"][title="draft-copy.md"]')).not.toBeNull();
    expect(root.querySelector("textarea")).toBe(editor);
    expect(editor.value).toBe(draft);
    expect(apiMocks.create).toHaveBeenCalledExactlyOnceWith("draft-copy.md", draft);
    expect(apiMocks.write).toHaveBeenCalledTimes(1);
  });

  it("a folder that is gone copies the edits on a press", async () => {
    act(() => premended.setPremended(true));
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    apiMocks.write.mockRejectedValueOnce(coded("not_found", "/w does not exist"));
    await editAndSave("# Keep me");
    expect(card()?.dataset.failure).toBe("gone");
    expect([...(card()?.querySelectorAll(".mini-fail-acts button") ?? [])].map((x) => x.textContent)).toEqual(["Copy your edits", "Details"]);
    expect(writeText).not.toHaveBeenCalled();
    await press("Copy your edits");
    expect(writeText).toHaveBeenCalledWith("# Keep me");
    expect(sdk.toast).toHaveBeenCalledWith("Copied your edits.");
  });

  it("does not copy an older draft before the current edit finishes composing", async () => {
    act(() => premended.setPremended(true));
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      apiMocks.write.mockRejectedValueOnce(coded("not_found", "/w does not exist"));
      await editAndSave("# Keep me");
      const editor = must(root.querySelector("textarea"), "the editor");
      await act(() => {
        editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        editor.value = "# Keep me あ";
      });
      await press("Copy your edits");
      expect(writeText).not.toHaveBeenCalled();
      expect(sdk.toast).not.toHaveBeenCalledWith("Copied your edits.");
      expect(root.querySelector("textarea")).toBe(editor);
      expect(editor.value).toBe("# Keep me あ");
      await act(() => {
        editor.value = "# Keep me あさ";
        editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "あさ" }));
      });
      await press("Copy your edits");
      expect(writeText).toHaveBeenCalledExactlyOnceWith("# Keep me あさ");
      expect(sdk.toast).toHaveBeenLastCalledWith("Copied your edits.");
      expect(apiMocks.write).toHaveBeenCalledTimes(1);
    } finally {
      if (previous) Object.defineProperty(navigator, "clipboard", previous);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("does not copy older Files edits through a late clipboard fallback", async () => {
    act(() => premended.setPremended(true));
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const originalFallback = Object.getOwnPropertyDescriptor(document, "execCommand");
    let fail!: (error: Error) => void;
    const attempted = new Promise<void>((_resolve, reject) => { fail = reject; });
    const writeText = vi.fn().mockReturnValueOnce(attempted).mockRejectedValue(new Error("Fixture clipboard denied"));
    const fallback = vi.fn((_command: string) => {
      expect(root.ownerDocument.querySelector<HTMLTextAreaElement>(".copy-buffer")?.value).toBe("# Keep newer edits");
      return true;
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    try {
      apiMocks.write.mockRejectedValueOnce(coded("not_found", "/w does not exist"));
      await editAndSave("# Keep original edits");
      await press("Copy your edits");
      expect(writeText).toHaveBeenCalledExactlyOnceWith("# Keep original edits");
      const editor = must(root.querySelector("textarea"), "the editor");
      await act(() => { editor.value = "# Keep newer edits"; editor.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { fail(new Error("Fixture clipboard denied")); await attempted.catch(() => {}); });
      expect(fallback).not.toHaveBeenCalled();
      expect(sdk.toast).not.toHaveBeenCalled();
      expect(editor.value).toBe("# Keep newer edits");

      await press("Copy your edits");
      expect(writeText).toHaveBeenLastCalledWith("# Keep newer edits");
      expect(fallback).toHaveBeenCalledExactlyOnceWith("copy");
      expect(sdk.toast).toHaveBeenCalledExactlyOnceWith("Copied your edits.");
      expect(apiMocks.write).toHaveBeenCalledTimes(1);
    } finally {
      fail(new Error("Fixture cleanup"));
      if (originalFallback) Object.defineProperty(document, "execCommand", originalFallback); else Reflect.deleteProperty(document, "execCommand");
      if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard); else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("the card goes back to the line when the lab is turned off", async () => {
    act(() => premended.setPremended(true));
    apiMocks.write.mockRejectedValueOnce(coded("network_error", "Failed to fetch"));
    await editAndSave();
    expect(card()?.dataset.failure).toBe("host");
    act(() => premended.setPremended(false)); await flush();
    expect(card()).toBeNull();
    expect(root.querySelector(".preview-column .error-note")?.textContent).toContain("Failed to fetch");
  });
});
