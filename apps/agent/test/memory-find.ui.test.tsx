// @vitest-environment happy-dom
// The Memory sheet's Items tab: a find box narrows the kept items by their words, and says so when nothing matches.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MemoryItem } from "../src/core/memory";
import type { Controller, UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

const T0 = Date.now() - 86_400_000;
const item = (id: string, text: string): MemoryItem => ({
  id, type: "fact", text, scope: "workspace", author: "person", source: { kind: "sheet", at: T0 },
  chats: [], origin: {}, createdAt: T0, updatedAt: T0, validFrom: T0, uses: 0, importance: 3, status: "active", pinned: false,
} as MemoryItem);

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

it("finds a remembered item by its words", async () => {
  const items = [item("a", "The staging server is Orion"), item("b", "Deploys happen on Friday"), item("c", "The team uses pnpm"), item("d", "Orion runs Linux")];
  const c = { mini: { settings: {} }, closeMemory: vi.fn(), addMemory: vi.fn(), editMemory: vi.fn(), forgetMemory: vi.fn(), undoMemory: vi.fn() } as unknown as Controller;
  const s = { memory: { open: true, items, ctx: { workspace: "w" } }, convs: [], runs: {} } as unknown as UiState;
  await act(() => { render(<MemorySheet c={c} s={s} />, root); });
  const box = root.querySelector<HTMLInputElement>('input[aria-label="Find a remembered item"]');
  if (!box) throw new Error("no find box");
  const texts = () => [...root.querySelectorAll(".mem-list li")].map((li) => li.textContent ?? "");
  expect(texts()).toHaveLength(4);
  await act(() => { box.value = "orion"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(texts()).toHaveLength(2);
  await act(() => { box.value = "nothing like this"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.textContent).toContain("Nothing here matches");
});
