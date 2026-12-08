// @vitest-environment happy-dom
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import type { RestoreReview } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const wired = vi.hoisted(() => ({
  checkpoints: vi.fn(), diff: vi.fn(), restore: vi.fn(), toast: vi.fn(),
}));
vi.mock("../src/api", () => ({
  api: {
    list: async () => ({ path: "", entries: [{ path: "fixture.txt", name: "fixture.txt", kind: "file", size: 10 }] }),
    read: async () => ({ preview: { kind: "text", content: "Synthetic preview", size: 10 } }),
    recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
    checkpoints: wired.checkpoints, diff: wired.diff, restore: wired.restore,
  },
  explain: (error: Error) => error.message,
}));
vi.mock("@mini/sdk", () => ({ mini: {
  view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle() {}, toast: wired.toast },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as typeof ResizeObserver;

it("refuses a stale restore and accepts a fresh comparison on disposable bytes", async () => {
  const root = await mkdtemp(join(tmpdir(), "mini-files-restore-probe-"));
  const f = join(root, "fixture.txt");
  const { ctx, store } = fakeCtx();
  const cap = ctx.cap;
  ctx.cap = async <T,>(capability: string, op: string, input?: unknown): Promise<T> => {
    if (capability !== "host.fs") return cap<T>(capability, op, input);
    const args = input as { path: string; content?: string };
    if (args.path !== "$" + "{workspace}/fixture.txt") throw new Error("Unexpected filesystem path");
    if (op === "stat") {
      const st = await stat(f);
      return { exists: true, kind: "file", size: st.size, mtime: st.mtimeMs } as T;
    }
    if (op === "read") return { content: await readFile(f, "utf8") } as T;
    if (op === "write") { await writeFile(f, args.content!, "utf8"); return { ok: true } as T; }
    throw new Error("Unexpected filesystem operation: " + op);
  };
  const rootEl = document.createElement("div");
  document.body.append(rootEl);
  const press = (label: string) => act(async () => {
    const target = [...rootEl.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    expect(target).toBeTruthy();
    target!.click();
  });
  try {
    await writeFile(f, "A checkpoint");
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path: "fixture.txt" }, ctx);
    await writeFile(f, "B reviewed");
    wired.checkpoints.mockImplementation((path?: string) => worker["files.checkpoint.list.v1"]({ path }, ctx));
    wired.diff.mockImplementation((id: string) => worker["files.checkpoint.diff.v1"]({ id }, ctx));
    let safetyId: string | undefined;
    wired.restore.mockImplementation(async (id: string, review: RestoreReview) => {
      const outcome = await worker["files.checkpoint.restore.v1"]({ id, review }, ctx);
      safetyId = outcome.safetyCheckpointId;
      return outcome;
    });
    await act(async () => { render(<App />, rootEl); });
    await press("Open checkpoints");
    await vi.waitFor(() => expect(rootEl.querySelector(".checkpoint-main")).toBeTruthy());
    await press("Restore");
    const comparison = () => rootEl.querySelector('[aria-label="Reviewed checkpoint comparison"]')?.textContent;
    await vi.waitFor(() => expect(comparison()).toContain("B reviewed"));
    await writeFile(f, "C newer writer");
    await press("Restore file");
    await vi.waitFor(() => expect(rootEl.textContent).toContain(" changed since you reviewed"));
    expect(await readFile(f, "utf8")).toBe("C newer writer");
    expect((await worker["files.checkpoint.list.v1"]({ path: "fixture.txt" }, ctx)).checkpoints).toHaveLength(1);
    expect(wired.toast).not.toHaveBeenCalledWith("Checkpoint restored");
    await press("Restore");
    await vi.waitFor(() => expect(comparison()).toContain("C newer writer"));
    await press("Restore file");
    await vi.waitFor(() => expect(wired.toast).toHaveBeenCalledWith("Checkpoint restored"));
    expect(wired.restore.mock.calls.map(([id]) => id)).toEqual([checkpoint.id, checkpoint.id]);
    expect(await readFile(f, "utf8")).toBe("A checkpoint");
    expect(safetyId).toBeTruthy();
    const safety = (await worker["files.checkpoint.list.v1"]({ path: "fixture.txt" }, ctx)).checkpoints
      .find(row => row.id === safetyId);
    expect(store.get(safety!.contentKey)).toBe("C newer writer");
  } finally {
    await act(async () => { render(null, rootEl); });
    rootEl.remove();
    await rm(f, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});
