// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";

const api = vi.hoisted(() => ({
  list: async () => ({ path: "", entries: [] }),
  recent: async () => ({ items: [] }),
  bookmarks: async () => ({ bookmarks: [] }),
  read: async () => ({ preview: { kind: "text", content: "" } }),
  create: vi.fn(async (path: string) => ({ path, bytes: 0 })),
  checkpoints: async () => ({ checkpoints: [] }),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" },
  on: () => () => {}, handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
} }));

it("keeps a cancelled file creation closed and uses the latest name on a fresh submission", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  function required<T>(control: T | undefined | null): T {
    if (!control) throw new Error("Files control not rendered");
    return control;
  }
  const button = (text: string) => required([...root.querySelectorAll("button")].find(b => b.textContent === text));
  const input = () => required(root.querySelector<HTMLInputElement>('input[aria-label="Name"]'));
  const type = (name: string) => {
    input().value = name;
    input().dispatchEvent(new Event("input", { bubbles: true }));
  };
  const reopen = () => act(() => required(root.querySelector<HTMLButtonElement>('[aria-label="New file"]')).click());
  try {
    await act(() => render(<App />, root));
    await reopen();
    await act(() => type("cancelled.md"));
    await act(() => { const stale = button("Create file"); button("Cancel").click(); stale.click(); });
    expect(api.create).not.toHaveBeenCalled();
    expect(root.querySelector('input[aria-label="Name"]')).toBeNull();

    await reopen();
    await act(() => type("obsolete.md"));
    await act(() => {
      input().dispatchEvent(new Event("compositionstart", { bubbles: true }));
      type("下書");
      button("Create file").click();
    });
    expect(api.create).not.toHaveBeenCalled();
    await act(() => {
      input().value = "議事録.md";
      input().dispatchEvent(new Event("compositionend", { bubbles: true }));
      button("Create file").click();
    });
    expect(api.create).toHaveBeenCalledExactlyOnceWith("議事録.md");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
