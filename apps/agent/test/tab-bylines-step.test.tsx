// @vitest-environment happy-dom
// A tab action's step row shows the count-only line the engine stored as its summary.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tabByline } from "../src/core/prompt";
import type { Run, Step } from "../src/core/types";
import { StepsBlock } from "../src/ui/parts";

const c = { state: { runs: {} }, mini: { ui: { openView() {} } } } as never;
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const output = { ok: true, closed: 2, closedIds: ["t1", "t2"], skipped: [{ id: "t3", reason: "pinned" }] };
const step = (): Step => ({
  id: "s1", kind: "tool", action: "browser.tabs.close.v1", title: "Close tabs", status: "ok", startedAt: 1,
  summary: tabByline("browser.tabs.close.v1", output), output,
});

describe("a finished tab-closing step", () => {
  it("reads as the count, with no page name, address or id", async () => {
    const steps = [step()];
    await act(() => render(<StepsBlock steps={steps} run={{ id: "run_1", steps, status: "done" } as unknown as Run} c={c} />, root));
    await act(() => root.querySelector<HTMLButtonElement>(".steps-toggle")?.click());
    expect(root.textContent).toContain("Close tabs");
    expect(root.textContent).toContain("Closed 2 tabs, kept 1");
    expect(root.textContent).not.toMatch(/closedIds|t1|pinned/);
  });
});
