// @vitest-environment happy-dom
// The Memory sheet's "Remember in this workspace / project" switches in a real DOM: shown only where there is a real choice,
// an off switch always shown, the Add form hidden and Tidy now disabled while off, and a switch that could not be read.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Controller, UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

function make(o: { memory?: Partial<UiState["memory"]>; counts?: UiState["contextCounts"]; project?: string } = {}) {
  const c = {
    mini: { settings: {}, updateSettings: vi.fn(async () => {}) },
    setMemoryHere: vi.fn(async () => {}), retryMemoryRead: vi.fn(async () => {}), closeMemory: vi.fn(), tidyMemory: vi.fn(async () => {}),
    addMemory: vi.fn(async () => true), exportMemory: vi.fn(async () => ""), undoMemory: vi.fn(async () => {}), undoTidy: vi.fn(async () => {}),
  };
  const s = {
    memory: { open: true, loading: false, items: [], files: [], commits: [], personWide: true, ctx: { chatId: "c1", ...(o.project ? { project: o.project } : {}) }, here: { workspace: true, project: true }, ...o.memory },
    contextCounts: o.counts, convs: [],
  };
  return { c, ui: <MemorySheet c={c as unknown as Controller} s={s as unknown as UiState} /> };
}

describe("the Memory sheet's remember-here switches", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const show = (ui: preact.ComponentChild) => act(() => render(ui, root));
  const sw = (label: string) => root.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`);
  const switches = () => [...root.querySelectorAll('button[role="switch"]')].map((b) => b.getAttribute("aria-label"));
  const add = () => root.querySelector('input[placeholder="I prefer short answers"]');
  const history = async () => {
    await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="More memory views"]')?.click());
    await act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === "History")?.click());
  };
  const tidy = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Tidy now"));

  it("shows nothing with one workspace and one project: no choice, no switch", async () => {
    await show(make({ counts: { workspaces: 1, projects: 1 }, project: "p1" }).ui);
    expect(switches()).toEqual([]);
    expect(add()).not.toBeNull();
  });

  it("shows nothing until the switches are read", async () => {
    await show(make({ memory: { here: undefined }, counts: { workspaces: 3, projects: 2 } }).ui);
    expect(switches()).toEqual([]);
    expect(root.textContent).not.toMatch(/Could not check/);
  });

  it("offers the workspace switch when there is more than one workspace", async () => {
    await show(make({ counts: { workspaces: 2, projects: 0 } }).ui);
    expect(switches()).toEqual(["Remember in this workspace"]);
    expect(sw("Remember in this workspace")?.getAttribute("aria-checked")).toBe("true");
  });

  it("offers the project row only when the open chat is in a project and the workspace has more than one", async () => {
    await show(make({ counts: { workspaces: 2, projects: 2 } }).ui);
    expect(switches()).toEqual(["Remember in this workspace"]);
    render(null, root);
    await show(make({ counts: { workspaces: 2, projects: 2 }, project: "p1" }).ui);
    expect(switches()).toEqual(["Remember in this workspace", "Remember in this project"]);
  });

  it("flips a switch through the controller", async () => {
    const { c, ui } = make({ counts: { workspaces: 2, projects: 2 }, project: "p1" });
    await show(ui);
    await act(() => sw("Remember in this project")?.click());
    expect(c.setMemoryHere).toHaveBeenCalledWith("project", false);
    await act(() => sw("Remember in this workspace")?.click());
    expect(c.setMemoryHere).toHaveBeenCalledWith("workspace", false);
  });

  it("keeps a switch that is already off in view, even with nothing else to choose, and says notes are kept", async () => {
    await show(make({ memory: { here: { workspace: false, project: true } }, counts: { workspaces: 1, projects: 1 } }).ui);
    expect(sw("Remember in this workspace")?.getAttribute("aria-checked")).toBe("false");
    expect(root.textContent).toContain("Memory is off here. The agent does not read or save anything. Your notes are kept.");
  });

  it("hides the Add form and disables Tidy now while off, and shows both while on", async () => {
    await show(make({ memory: { here: { workspace: false, project: true } }, counts: { workspaces: 2, projects: 0 } }).ui);
    expect(add()).toBeNull();
    await history();
    expect(tidy()?.disabled).toBe(true);
    expect(root.textContent).toContain("Memory is off here, so nothing is tidied.");
    render(null, root);
    await show(make({ counts: { workspaces: 2, projects: 0 } }).ui);
    expect(add()).not.toBeNull();
  });

  it("a project switched off shows the same", async () => {
    await show(make({ memory: { here: { workspace: true, project: false } }, counts: { workspaces: 1, projects: 1 }, project: "p1" }).ui);
    expect(sw("Remember in this project")?.getAttribute("aria-checked")).toBe("false");
    expect(add()).toBeNull();
  });

  it("when the switch could not be read, says so, treats memory as off and offers Retry", async () => {
    const { c, ui } = make({ memory: { here: undefined, hereFailed: true } });
    await show(ui);
    expect(root.textContent).toContain("Could not check whether the agent remembers here, so it does not.");
    expect(add()).toBeNull();
    await history();
    expect(tidy()?.disabled).toBe(true);
    await act(() => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Retry")?.click());
    expect(c.retryMemoryRead).toHaveBeenCalled();
  });
});
