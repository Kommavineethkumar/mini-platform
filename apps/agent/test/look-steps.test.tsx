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

const show = async (steps: Step[], status?: Run["status"]) => {
  await act(() => render(<StepsBlock steps={steps} run={{ id: "run_1", steps, status } as unknown as Run} c={c} />, root));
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

describe("a finished run's steps", () => {
  it("fold to their head once the run ended, and a click opens them", async () => {
    const toggle = await show([step(), step({ id: "s2", title: "File the reply", status: "error", error: "The folder is gone." })], "done");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBeNull();
    expect(root.textContent).not.toContain("Send the note");
    expect(toggle.querySelector(".steps-label")?.textContent).toBe("2 steps");
    expect(toggle.querySelector(".steps-failed")?.textContent).toBe("· 1 failed");
    // Ended, the head has no spinner and no Open trace of its own: the footer holds it.
    expect(toggle.querySelector(".mini-spin")).toBeNull();
    expect(root.querySelector(".steps-trace")).toBeNull();
    await act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const list = root.querySelector(".steps-list");
    expect(list?.id).toBeTruthy();
    expect(toggle.getAttribute("aria-controls")).toBe(list?.id);
    expect(list?.textContent).toContain("Send the note");
    // A failed row says so in a word, and why under it while closed.
    const failed = root.querySelector<HTMLButtonElement>("button.step.error");
    expect(failed?.querySelector(".step-state")?.textContent).toBe("Failed");
    expect(failed?.nextElementSibling?.classList.contains("step-err")).toBe(true);
    expect(failed?.nextElementSibling?.textContent).toBe("The folder is gone.");
  });

  it("stay open when a step waits on the person or was stopped at customs", async () => {
    const waiting = await show([step(), step({ id: "s2", title: "Delete the folder", status: "waiting" })], "done");
    expect(waiting.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Delete the folder");
    render(null, root);
    const customs = await show([step({ customs: { room: "room_birch", roomName: "Birch", itemId: "m_b" } })], "done");
    expect(customs.getAttribute("aria-expanded")).toBe("true");
    expect(root.textContent).toContain("Send the note");
  });

  it("folded while the run works, the head names the step at work beside the one spinner", async () => {
    applyLook({ lookSteps: "folded" });
    const toggle = await show([step(), step({ id: "s2", title: "Read the inbox", status: "running" })], "running");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.querySelector(".steps-now")?.textContent).toBe("· Read the inbox");
    expect(toggle.querySelectorAll(".mini-spin")).toHaveLength(1);
    expect(root.querySelectorAll(".mini-spin")).toHaveLength(1);
    expect(root.querySelector(".steps-trace")?.textContent).toBe("Open trace");
    await act(() => toggle.click());
    // Opened, the spinner is the row's and the head is the chevron again.
    expect(toggle.querySelector(".steps-now")).toBeNull();
    expect(toggle.querySelector(".mini-spin")).toBeNull();
    expect(root.querySelector("button.step.running .mini-spin")).not.toBeNull();
  });
});
