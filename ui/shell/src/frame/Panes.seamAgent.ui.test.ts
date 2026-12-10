// @vitest-environment happy-dom
// Living seams, round thirty-one, end to end in the shell: the host's `activity.appended` row for an action the Agent called
// in Notes, with the Agent and Notes side by side, reaches the seam through the shell's own event handling and is drawn on
// the divider between them, in Notes' own title for the action. With the lab off, the same row draws nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { MiniEvent } from "@mini/types";
import { Panes } from "./Panes";
import type { ShellLayout } from "../state/layout";
import { apps, focusedId, handleEvent, layout, winH, winW } from "../state/store";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, seamLog } from "../state/seamsSession";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, syncFrameLayerNow: () => {} }));

const A = "dev.mini.agent", N = "dev.mini.notes";
const app = (id: string, name: string, actions: { id: string; title: string }[] = []) =>
  ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], entry: {}, actions } }) as never;
let root: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f: FrameRequestCallback) => { f(performance.now()); return 0; });
  root = document.createElement("div"); document.body.append(root);
  winW.value = 1600; winH.value = 858;
  apps.value = [app(A, "Agent"), app(N, "Notes", [{ id: "notes.update.v1", title: "Update a note" }])];
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  clearSeams(); resetLabsForTest();
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const agentNotes = (): ShellLayout => ({ mode: 2, items: [{ id: "ag", appId: A, viewId: "main", slot: "pane" }, { id: "no", appId: N, viewId: "main", slot: "pane" }] });
const show = (l: ShellLayout) => { layout.value = l; act(() => render(h(Panes, {}), root)); };
const update: MiniEvent = {
  type: "activity.appended", at: 1,
  activity: {
    id: "act_9", at: 1, kind: "action.invoke", result: "ok", actor: { kind: "agent", runId: "run_7", appId: A }, appId: N,
    action: "notes.update.v1", summary: "Agent: Update a note", detail: { sideEffect: "local", approvedBy: "req_3" },
  },
};

describe("what the Agent changed, drawn on the seam", () => {
  it("draws the Agent's change in Notes on the divider between them", () => {
    labSeams.value = true;
    show(agentNotes());
    expect(root.querySelector(".seam-badge")).toBeNull();
    act(() => handleEvent(update));
    expect(seamLog.value).toHaveLength(1);
    const badge = must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge");
    expect(badge.textContent).toBe("1");
    act(() => badge.focus());
    const ledger = must(root.querySelector<HTMLElement>(".seam-ledger"), ".seam-ledger");
    expect(ledger.querySelector(".lg-line")?.textContent).toMatch(/^Agent → Notes: 1 change by the Agent, last at /);
    expect(ledger.querySelector(".lg-what")?.textContent).toMatch(/^The Agent changed Notes: Update a note \(you said yes to it\), /);
  });

  it("draws and keeps nothing with the lab off", () => {
    show(agentNotes());
    act(() => handleEvent(update));
    expect(seamLog.value).toEqual([]);
    expect(root.querySelector(".seam-badge")).toBeNull();
  });
});
