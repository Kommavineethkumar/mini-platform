// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { GraphProgressObservation } from "../src/core/task-graph";
import { GraphProgressPreview } from "../src/ui/GraphProgressPreview";
import type { Controller } from "../src/ui/controller";

it("can close a private progress preview while refreshing without showing the late result", async () => {
  const root = document.createElement("div");
  const c = {
    mini: { on: () => () => {} },
    canPreviewTaskGraphProgress: () => true,
    hasPendingAgentProgressSend: async () => false,
  };
  let finish!: (snapshot: GraphProgressObservation) => void;
  const inspect = vi.fn<() => Promise<GraphProgressObservation>>()
    .mockResolvedValueOnce({ status: "running", observedAt: 1 } as GraphProgressObservation)
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const button = (text: string) => {
    const found = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    if (!found) throw new Error(`Missing progress button: ${text}`);
    return found;
  };
  try {
    await act(async () => { render(<GraphProgressPreview c={c as unknown as Controller} observe={inspect} />, root); });
    await act(async () => { button("Preview progress").click(); });
    await act(() => { button("Refresh preview").click(); });
    await act(() => { button("Close preview").click(); });
    expect(root.querySelector('[aria-label="Private progress preview"]')).toBeNull();
    expect(button("Preview progress").disabled).toBe(false);
    await act(async () => { finish({ status: "waiting-for-review", observedAt: 2 } as GraphProgressObservation); });
    expect(root.querySelector('[aria-label="Private progress preview"]')).toBeNull();
    expect(inspect).toHaveBeenCalledTimes(2);
  } finally {
    render(null, root);
  }
});
