// @vitest-environment happy-dom
// The look's Tool steps choice: a turn's steps are listed from the start, or folded to their summary line
// until opened. A step that waits on the person opens the block either way, so a request is never hidden.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import { applyLook } from "../src/ui/look";
import { StepsBlock } from "../src/ui/parts";

const step = (o: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "mail.send.v1", title: "Send the note", status: "ok", startedAt: 1, ...o });
const c = { state: { runs: {} }, mini: { ui: { openView() {} } } } as never;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); applyLook({}); });

const show = async (steps: Step[]) => {
  await act(() => render(<StepsBlock steps={steps} run={{ id: "run_1", steps } as unknown as Run} c={c} />, root));
  return root.querySelector<HTMLButtonElement>(".steps-toggle") as HTMLButtonElement;
};

describe("the look's Tool steps choice", () => {
  it("lists the steps from the start by default", async () => {
    const toggle = await show([step()]);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Send the note");
  });

  it("folds them when chosen, and a click opens them", async () => {
    applyLook({ lookSteps: "folded" });
    const toggle = await show([step()]);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(root.textContent).not.toContain("Send the note");
    await act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Send the note");
  });

  it("opens a folded block while a step waits on the person", async () => {
    applyLook({ lookSteps: "folded" });
    const toggle = await show([step(), step({ id: "s2", title: "Delete the folder", status: "waiting" })]);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Delete the folder");
  });
});
