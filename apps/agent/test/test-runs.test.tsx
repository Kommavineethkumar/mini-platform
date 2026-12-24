// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { testRuns } from "../src/core/testRuns";
import type { Run, Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { TestRuns } from "../src/ui/TestRuns";

const box = () => document.body.appendChild(document.createElement("div"));
afterEach(() => { document.body.innerHTML = ""; });
const step = (id: string, output: unknown, over: Partial<Step> = {}): Step => ({ id, kind: "tool", action: "testing.run.v1", title: "Check one collection", status: "ok", output, ...over }) as Step;
const open = (collection: string) => ({ app: "dev.mini.testing", view: "main", params: { collection } });

it("says how each run went and opens that run in Tests", () => {
  const openView = vi.fn(), c = { mini: { ui: { openView } } } as unknown as Controller;
  const run = { steps: [step("a", { message: "9 of 10 passed. “Create user” failed.", ok: false, open: open("c1") }), step("b", { message: "All 3 passed.", ok: true, open: open("c2") })] } as Pick<Run, "steps">;
  const root = box();
  act(() => render(<TestRuns run={run} c={c} />, root));
  expect([...root.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["9 of 10 passed. “Create user” failed.Open in Tests", "All 3 passed.Open in Tests"]);
  act(() => root.querySelector("button")?.click());
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.testing", view: "main", params: { collection: "c1" } });
});
it("shows nothing for a run that was refused, or an answer that is not from Tests", () => {
  expect(testRuns({ steps: [step("a", undefined, { status: "error" }), step("b", { message: "x", open: { app: "dev.other", params: { collection: "c" } } }), step("c", { message: "x", open: open("c") }, { action: "other.run.v1" })] })).toEqual([]);
});
