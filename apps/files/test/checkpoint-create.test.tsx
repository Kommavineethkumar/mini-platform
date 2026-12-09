// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";

const api = vi.hoisted(() => ({
  list: async () => ({ path: "", entries: ["first.txt", "second.txt"].map(name => ({ path: name, name, kind: "file", size: 1 })) }),
  read: vi.fn(async () => ({ preview: { kind: "text", content: "Fixture" } })),
  recent: async () => ({ items: [] }),
  bookmarks: async () => ({ bookmarks: [] }),
  checkpoints: vi.fn(async () => ({ checkpoints: [] })),
  createCheckpoint: vi.fn(async () => {}),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" },
  on: () => () => {}, handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
} }));

it("creates one checkpoint and does not reopen Rewind over a different file", async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  api.createCheckpoint.mockReturnValueOnce(pending);
  const root = document.createElement("div"); document.body.append(root);
  const create = () => root.querySelector<HTMLButtonElement>('[aria-label="Create checkpoint"]');
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(create()).not.toBeNull());
    await act(() => { const button = create(); button?.click(); button?.click(); });
    expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("first.txt", "Manual checkpoint");
    await act(() => { [...root.querySelectorAll<HTMLElement>(".file-row")].find(el => el.textContent?.includes("second.txt"))?.click(); });
    await vi.waitFor(() => expect(api.read).toHaveBeenLastCalledWith("second.txt"));
    await act(async () => { finish(); await pending; });
    expect(api.checkpoints).not.toHaveBeenCalledWith("first.txt");
    expect(root.textContent).not.toContain("Checkpoints / Rewind");
    await act(() => create()?.click());
    expect(api.createCheckpoint).toHaveBeenLastCalledWith("second.txt", "Manual checkpoint");
    await vi.waitFor(() => expect(root.textContent).toContain("Checkpoints / Rewind"));
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove();
  }
});
