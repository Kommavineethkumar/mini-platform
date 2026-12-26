// @vitest-environment happy-dom
// A step is named in words on the rows of the chat and the run page: never a tool's name ("todo"), an action's id or the
// host's own error text, which stays in the opened step (core/virtual-names.ts, core/failureWords.ts).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Step } from "../src/core/types";
import { StepRow } from "../src/ui/parts";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const step = (o: Partial<Step>): Step => ({ id: "s", kind: "tool", title: "", status: "ok", startedAt: 1, endedAt: 2, ...o });
const FAIL = "notes.search.open.v1 does not take query.";

it("names a step an older run recorded as its bare tool", async () => {
  await act(() => render(<StepRow step={step({ title: "todo" })} />, root));
  expect(root.querySelector(".t")?.textContent).toBe("Update the checklist");
});

it("says a failed call in plain words, with the host's own text only in the opened step", async () => {
  await act(() => render(<StepRow step={step({ action: "notes.search.open.v1", title: "Open a search", status: "error", error: FAIL })} />, root));
  expect(root.textContent).toContain("The agent asked for this in a way the app does not understand.");
  expect(root.textContent).not.toContain("does not take");
  await act(() => root.querySelector<HTMLButtonElement>("button.step")?.click());
  expect(root.querySelector(".step-detail .step-id")?.textContent).toBe(FAIL);
});
