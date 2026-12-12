// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { IssuesTab } from "../src/ui/IssuesTab";
import type { Controller, UiState } from "../src/ui/controller";

it("retires a canceled clear confirmation immediately and consumes the next confirmation once", async () => {
  const root = document.createElement("div");
  const c = { state: { actions: [] }, loadIssues: vi.fn(async () => {}), clearHealthData: vi.fn(async () => true) };
  const s = { health: { on: false, loading: false, issues: [] }, convs: [] };
  const button = (text: string) => {
    const match = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    if (!match) throw new Error(`Missing ${text} button`);
    return match;
  };
  try {
    await act(() => { render(<IssuesTab c={c as unknown as Controller} s={s as unknown as UiState} />, root); });
    await act(() => { button("Clear run health data").click(); });
    await act(async () => {
      button("Cancel").click();
      button("Clear it").click();
    });
    expect(c.clearHealthData).not.toHaveBeenCalled();

    await act(() => { button("Clear run health data").click(); });
    await act(async () => {
      const confirm = button("Clear it");
      confirm.click();
      confirm.click();
    });
    expect(c.clearHealthData).toHaveBeenCalledTimes(1);
  } finally {
    render(null, root);
  }
});
