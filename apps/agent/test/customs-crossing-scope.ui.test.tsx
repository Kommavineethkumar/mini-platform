// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { CustomsNote } from "../src/ui/CustomsNote";
import type { Controller } from "../src/ui/controller";

it("cannot copy a different room's replacement note from a stale crossing form", async () => {
  const root = document.createElement("div");
  const draft = (room: string) => ({ runId: "r1", stepId: "same-step", room, roomName: room, text: "Fixture question", state: "editing" });
  const c = {
    state: { customsCrossing: draft("first") },
    canAskAcross: () => true,
    copyCrossing: vi.fn(async () => true),
    closeCrossing: vi.fn(),
  };
  const show = () => act(() => { render(<CustomsNote c={c as unknown as Controller} />, root); });
  const click = (text: string) => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    if (!button) throw new Error(`Missing ${text} button`);
    button.click();
  };
  try {
    await show();
    c.state.customsCrossing = draft("replacement");
    await act(() => { click("Copy"); click("Cancel"); });
    expect(c.copyCrossing).not.toHaveBeenCalled();
    expect(c.closeCrossing).not.toHaveBeenCalled();
    await show();
    await act(() => { click("Copy"); });
    expect(c.copyCrossing).toHaveBeenCalledTimes(1);
  } finally {
    render(null, root);
  }
});
