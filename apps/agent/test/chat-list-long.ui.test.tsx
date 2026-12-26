// @vitest-environment happy-dom
// A long chat list draws its first rows, and the rest before the keyboard gets there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConvList } from "../src/ui/Chat";
import type { Controller, UiState } from "../src/ui/controller";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const rows = () => [...root.querySelectorAll<HTMLElement>(".conv-open")];

it("draws 60 rows of 200, and down goes on to the rest", async () => {
  const s = { convs: Array.from({ length: 200 }, (_, i) => ({ id: `c${i}`, title: `Chat ${i}`, updatedAt: 1000 - i, ...(i === 150 ? { pinned: true } : {}) })), sessions: {}, runs: {}, search: { query: "", hits: null } } as unknown as UiState;
  const c = { mini: {}, state: s, runSearch: vi.fn().mockResolvedValue(undefined), open: vi.fn() } as unknown as Controller;
  await act(() => render(<ConvList c={c} s={s} />, root));
  expect(rows()).toHaveLength(60);
  // Pinned chats are first, wherever they are in the list Mini keeps.
  expect(rows()[0]?.textContent).toContain("Chat 150");
  await act(() => { rows()[50]?.focus(); });
  for (let i = 0; i < 15; i++) await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement?.textContent).toContain("Chat 64");
  expect(rows().length).toBeLessThan(200);
});
