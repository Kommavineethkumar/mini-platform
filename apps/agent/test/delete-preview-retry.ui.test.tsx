// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConversationSummary } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { DeleteConfirm } from "../src/ui/DeleteConfirm";

type Preview = Awaited<ReturnType<Controller["deletePreview"]>>;
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const button = (title: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === title);

function setup() {
  const cv: ConversationSummary = { id: "fixture-chat", title: "Release notes", updatedAt: 1 };
  const deletePreview = vi.fn<Controller["deletePreview"]>().mockRejectedValueOnce(new Error("Unavailable"));
  const remove = vi.fn<Controller["remove"]>().mockResolvedValue({ forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 });
  const c = { mini: { settings: {} }, deletePreview, remove } as unknown as Controller;
  const close = vi.fn();
  const show = (target = cv) => render(<DeleteConfirm c={c} cv={target} running={false} onClose={close} />, root);
  return { cv, deletePreview, remove, show, close };
}

it("retries the same chat's cleanup preview once without calling deletion", async () => {
  const { cv, deletePreview, remove, close, show } = setup();
  let finish!: (preview: Preview) => void;
  deletePreview.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await act(async () => show());
  await vi.waitFor(() => expect(root.textContent).toContain("couldn’t check related notes or files"));
  const dialog = root.querySelector('[role="alertdialog"]');
  const retry = must(button("Retry cleanup preview"), "retry button");
  const confirm = must(button("Delete chat"), "delete button");
  expect(retry).toBeDefined();
  expect(confirm.disabled).toBe(false);
  await act(async () => { retry.click(); retry.click(); confirm.click(); });
  expect(deletePreview.mock.calls).toEqual([[cv.id], [cv.id]]);
  expect(remove).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(button("Delete chat")?.disabled).toBe(true);
  expect(root.textContent).toContain("Checking related notes and files");
  await act(async () => { finish({ learned: [], removable: [{ title: "Draft notes", app: "fixture" }], kept: [] }); });
  expect(root.querySelector('[role="alertdialog"]')).toBe(dialog);
  await vi.waitFor(() => expect(root.textContent).toContain("Draft notes"));
  expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  expect(button("Retry cleanup preview")).toBeUndefined();
  expect(button("Delete chat")?.disabled).toBe(false);
  expect(remove).not.toHaveBeenCalled();
});

it("keeps the original explicit choice to delete only the chat after an unreadable preview", async () => {
  const { cv, deletePreview, remove, show } = setup();
  await act(async () => show());
  expect(deletePreview).toHaveBeenCalledExactlyOnceWith(cv.id);
  await vi.waitFor(() => expect(root.textContent).toContain("Optional cleanup won’t run"));
  await act(async () => { must(button("Delete chat"), "delete button").click(); });
  expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, { forgetMemory: false, deleteFiles: false });
});
