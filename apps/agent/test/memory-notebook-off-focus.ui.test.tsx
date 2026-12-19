// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Controller, UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

function need<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Missing ${label}`);
  return value;
}

it("keeps keyboard focus in Memory when the open Notebook is switched off", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const unexpected = vi.fn((): never => { throw new Error("This fixture must not use a host action or fetch"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(unexpected);
  const selectedTab = () => need(root.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]'), "selected Memory tab");
  const focusLanded: Record<string, boolean> = {};
  try {
    for (const owner of ["close", "notebook"] as const) {
      const settings = { labsNotebook: true };
      const c = {
        mini: { settings },
        closeMemory: unexpected,
        addMemory: unexpected,
        exportMemory: unexpected,
        openMemoryInNotes: unexpected,
      } as unknown as Controller;
      const s = {
        memory: { open: true, loading: false, items: [], files: [], commits: [], personWide: false, ctx: {} },
        conv: { lastRunId: "fictional-latest" },
        runs: { "fictional-latest": { memory: { ids: [] } } },
        convs: [],
      } as unknown as UiState;
      const paint = () => act(() => render(<MemorySheet c={c} s={s} />, root));

      await paint();
      const dialog = need(root.querySelector<HTMLElement>('[role="dialog"]'), "Memory sheet");
      const show = need(dialog.querySelector<HTMLButtonElement>(".nb-tools button"), "Notebook usage control");
      const close = need(dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]'), "Memory Close");
      expect(selectedTab().textContent).toBe("Notebook");
      expect(show.textContent?.trim()).toBe("Show what the last answer used");
      expect(show.disabled).toBe(false);
      expect(show.getAttribute("aria-pressed")).toBe("false");

      const from = owner === "close" ? close : show;
      await act(() => from.focus());
      expect(document.activeElement).toBe(from);

      settings.labsNotebook = false;
      await paint();
      const items = selectedTab();
      expect(root.querySelector('[role="dialog"]')).toBe(dialog);
      expect(items.textContent).toBe("Items");
      expect(root.querySelector(".nb")).toBeNull();
      expect(show.isConnected).toBe(false);
      expect(close.isConnected).toBe(true);
      expect(unexpected).not.toHaveBeenCalled();
      focusLanded[owner] = document.activeElement === (owner === "close" ? close : items);
      await act(() => render(null, root));
    }
    expect(focusLanded).toEqual({ close: true, notebook: true });
  } finally {
    await act(() => render(null, root));
    root.remove();
    fetch.mockRestore();
  }
});
