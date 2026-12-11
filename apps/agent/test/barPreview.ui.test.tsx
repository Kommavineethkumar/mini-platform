// @vitest-environment happy-dom
// The bar knows the pane, the Agent's dry run drawn in its pane: the strip shows on the shell's ask, says nothing has run,
// lets presses through, goes when the shell ends it, and draws nothing for an action it has no dry run for.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { AgentBarDryRun, type BarLike } from "../src/ui/BarDryRun";
import type { AgentDryState, DryAsk } from "../src/ui/barPreview";

type Handler = (req: DryAsk) => { label?: string; end: () => void } | null;

function fakeBar() {
  let handler: Handler | null = null;
  const off = vi.fn(() => { handler = null; });
  const bar: BarLike = { onPreview: (h) => { handler = h; return off; } };
  return { bar, off, ask: (req: DryAsk) => { if (!handler) throw new Error("no handler"); return handler(req); } };
}

const state: AgentDryState = {
  conv: null,
  convs: [{ id: "c1", title: "Ring buffers" }],
  sessions: { c1: { running: true, runId: "run-a" } },
  session: { running: false },
  tasks: { loaded: true, runs: [], pausing: [] },
  runs: { "run-a": { id: "run-a", title: "Fix the build", conversationId: "c1", status: "running", startedAt: 1, origin: "ui", steps: [{ kind: "tool", status: "ok", title: "Read", startedAt: 1 }] } },
};

let root: HTMLElement;
afterEach(() => { render(null, root); root.remove(); });

function mount(bar: BarLike) {
  root = document.body.appendChild(document.createElement("div"));
  root.className = "ag-main";
  act(() => { render(<AgentBarDryRun c={{ state, mini: { bar } }} />, root); });
}

it("draws the strip on the shell's ask, with nothing to press, and takes it away when the shell ends it", () => {
  const f = fakeBar();
  mount(f.bar);
  expect(root.querySelector(".ag-bar-dry")).toBeNull();
  let drawn: ReturnType<Handler> = null;
  act(() => { drawn = f.ask({ action: "agent.run.cancel.v1", input: {} }); });
  expect(drawn).toMatchObject({ label: "Would stop the newest run going, 1 step in" });
  const strip = root.querySelector<HTMLElement>(".ag-bar-dry");
  expect(strip?.dataset.dry).toBe("stop");
  expect(strip?.textContent).toContain("Would stop “Fix the build”. Nothing has run yet.");
  expect(strip?.textContent).toContain("“Fix the build” in “Ring buffers”, 1 step so far.");
  expect(strip?.querySelectorAll("button, a, input, [tabindex]").length).toBe(0);
  act(() => { const d = drawn as ReturnType<Handler>; if (!d) throw new Error("nothing drawn"); d.end(); });
  expect(root.querySelector(".ag-bar-dry")).toBeNull();
});

it("shows a steering message as a quote and marks a refusal", () => {
  const f = fakeBar();
  mount(f.bar);
  act(() => { f.ask({ action: "agent.run.steer.v1", input: { task: "run-a", text: "Make sure the tests pass" } }); });
  expect(root.querySelector(".ag-bar-dry-quote")?.textContent).toBe("Make sure the tests pass");
  act(() => { f.ask({ action: "agent.chat.new.v1", input: {} }); });
  const strip = root.querySelector<HTMLElement>(".ag-bar-dry");
  expect(strip?.dataset.refused).toBe("true");
  expect(strip?.textContent).toContain("Nothing would change: this is a new chat already");
});

it("draws nothing for an action it has no dry run for, and stops listening when it goes", () => {
  const f = fakeBar();
  mount(f.bar);
  let out: ReturnType<Handler> = null;
  act(() => { out = f.ask({ action: "agent.memory.remember.v1", input: { text: "x" } }); });
  expect(out).toBeNull();
  expect(root.querySelector(".ag-bar-dry")).toBeNull();
  act(() => { render(null, root); });
  expect(f.off).toHaveBeenCalledTimes(1);
});

it("draws nothing without the SDK's bar", () => {
  mount(undefined as unknown as BarLike);
  expect(root.querySelector(".ag-bar-dry")).toBeNull();
});
