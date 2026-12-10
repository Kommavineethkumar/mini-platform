// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Store } from "../src/store";
import { ConfirmTile } from "../src/ui/ActionTile";
import { StoreCtx } from "../src/ui/ctx";

it.each(["cancel", "replace review"] as const)("does not invoke a dashboard action after %s", async action => {
  const first = { id: "fixture", label: "Confirm fixture", body: "First synthetic review" };
  const next = { ...first, body: "New synthetic review" };
  const confirming = signal<typeof first | null>(first);
  const runTile = vi.fn(async () => { confirming.value = null; });
  const store = { confirming, runTile } as unknown as Store;
  const root = document.body.appendChild(document.createElement("div"));
  const button = (name: string) => {
    const found = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
    if (!found) throw new Error(`Missing Dashboard action: ${name}`);
    return found;
  };
  try {
    await act(() => render(<StoreCtx.Provider value={store}><ConfirmTile /></StoreCtx.Provider>, root));
    const stale = button(first.label);
    await act(async () => {
      if (action === "cancel") button("Cancel").click();
      else confirming.value = next;
      stale.click();
    });
    expect(runTile).not.toHaveBeenCalled();
    expect(confirming.value).toBe(action === "cancel" ? null : next);

    await act(() => { confirming.value = next; });
    expect(root.textContent).toContain(next.body);
    await act(async () => { const fresh = button(next.label); fresh.click(); fresh.click(); });
    expect(runTile).toHaveBeenCalledExactlyOnceWith(next.id);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
