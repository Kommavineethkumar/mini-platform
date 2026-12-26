// @vitest-environment happy-dom
// A step row in the run detail names the work by its title ("Search agent conversations"), not by the action's id
// (`agent.conversations.search.v1`). The id stays in the opened step, for a person who wants to copy it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { Step } from "../src/core/types";
import { StepRow } from "../src/ui/parts";

const step = (over: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "agent.conversations.search.v1", title: "Search agent conversations · zebra", status: "ok", startedAt: 1, input: { q: "zebra" }, output: { conversations: [] }, ...over,
});

let root: HTMLElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; });
async function show(s: Step): Promise<HTMLElement> {
  root = document.createElement("div");
  document.body.append(root);
  await act(() => render(<StepRow step={s} />, root as HTMLElement));
  return root;
}

describe("a step row in the run detail", () => {
  it("does not show the raw action id beside the title", async () => {
    const r = await show(step());
    expect(r.querySelector(".step .t")?.textContent).toContain("Search agent conversations");
    expect(r.querySelector(".step")?.textContent).not.toContain("agent.conversations.search.v1");
  });

  it("keeps the id in the opened step", async () => {
    const r = await show(step());
    await act(() => { (r.querySelector(".step") as HTMLButtonElement).click(); });
    expect(r.querySelector(".step-id")?.textContent).toBe("agent.conversations.search.v1");
  });

  it("still says a parallel step is parallel", async () => {
    const r = await show(step({ virtualKind: "fanout", children: [] }));
    expect(r.querySelector(".step .a")?.textContent).toBe("parallel");
  });
});
