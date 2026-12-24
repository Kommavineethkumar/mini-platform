// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { VersionRow } from "../src/core/versions";
import { Versions } from "../src/ui/Versions";

vi.mock("../src/core/pictures", () => ({ pictureDoc: () => { throw new Error("No pictures in this fixture"); } }));

it("lets the keyboard browse pruned version metadata but never offers to restore it", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const row: VersionRow = { earlier: 0, versions: [
    { turnId: "fixture-old", index: 0, number: 1, ask: "Old", turns: 1, current: false, undone: false },
    { turnId: "fixture-now", index: 1, number: 2, ask: "Current", turns: 1, current: true, undone: false },
    { turnId: "fixture-later", index: 2, number: 3, ask: "Later", turns: 1, current: false, undone: true },
  ] };
  const restore = vi.fn();
  try {
    await act(() => { render(h(Versions, { row, onGoTo: restore }), root); });
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons).toHaveLength(3);
    for (const i of [0, 2]) {
      const button = buttons[i];
      if (!button) throw new Error("Expected pruned version control");
      await act(() => { button.focus(); });
      expect(document.activeElement).toBe(button);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(root.querySelector(".bd-versions-name")?.textContent).toContain("Not kept");
      expect(root.querySelector(".bd-versions-name")?.textContent).not.toContain("Press to show it");
      await act(() => { button.click(); });
    }
    expect(restore).not.toHaveBeenCalled();
    expect(root.querySelector("iframe")).toBeNull();
  } finally {
    await act(() => { render(null, root); });
    root.remove();
  }
});
