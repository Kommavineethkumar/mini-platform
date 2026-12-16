// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { MetricsGroup, MetricsSnapshot } from "../src/core/types";
import { PondSection } from "../src/ui/Pond";
import { snapshot } from "./fixtures";

it.each(["pond", "list"] as const)("does not reopen a disappeared part's numbers in %s without a fresh selection", async (view) => {
  const root = document.createElement("div");
  document.body.append(root);
  const onNumbers = vi.fn();
  const nameOf = (g: MetricsGroup) => g.label;
  const first = snapshot({ t: 1000 });
  const updated = snapshot({ t: 3000, groups: first.groups.map((g) => g.id === "webview" ? { ...g, rssBytes: 190 * 1024 ** 2 } : g) });
  const absent = snapshot({ t: 5000, groups: updated.groups.filter((g) => g.id !== "webview") });
  const appeared = snapshot({ t: 7000 });
  const show = (snap: MetricsSnapshot) => act(() => {
    render(<PondSection snap={snap} hist={[]} view={view} nameOf={nameOf} onNumbers={onNumbers} />, root);
  });
  const button = () => root.querySelector<HTMLButtonElement>(view === "pond" ? 'button[data-id="webview"]' : 'button[aria-label="Numbers for Web pages"]');
  const detail = () => root.querySelector("#pond-detail");
  const select = () => act(() => {
    const b = button();
    if (!b) throw new Error("Synthetic Web pages group is missing");
    b.click();
  });

  try {
    await show(first);
    await select();
    expect(button()?.getAttribute("aria-expanded")).toBe("true");
    expect(detail()?.textContent).toContain("180 MB");
    await show(updated);
    expect(detail()?.textContent).toContain("190 MB");
    await show(absent);
    expect(detail()).toBeNull();
    expect(button()).toBeNull();
    await show(appeared);
    expect(detail()).toBeNull();
    expect(button()?.getAttribute("aria-expanded")).toBe("false");
    await select();
    expect(detail()?.textContent).toContain("180 MB");
    expect(onNumbers).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
