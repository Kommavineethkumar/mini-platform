// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo, ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import type { PageProps } from "../common/shell";
import { labCopyCall, resetLabsForTest } from "../../state/labs";
import { isWindowCall, noteWindowCall, resetWindowCallsForTest } from "../../state/windowCalls";
import { callHeld, callsToggled } from "../../frame/callView";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  resetLabsForTest(); resetWindowCallsForTest(); callsToggled.value = false; callHeld.value = false; vi.restoreAllMocks();
});

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (vnode: ComponentChild) => { act(() => { render(vnode, root); }); for (let i = 0; i < 6; i++) await flush(); };

const TAG = {
  appId: "dev.mini.notes", appName: "Notes", id: "notes.tag.v1", title: "Tag a note", sideEffect: "write", handler: "worker",
  input: { type: "object", required: ["note", "color"], properties: { note: { type: "string" }, color: { enum: ["red", "blue"] } } },
} as unknown as ActionInfo;
const ev = (id: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id, at: Date.now() - 60_000, actor: { kind: "user" }, kind: "action.invoke", appId: "dev.mini.notes", action: TAG.id,
  summary: "You: Tag a note", result: "ok", detail: { invocation: `inv_${id}`, input: { note: "Salary review with Dana", color: "red" } }, ...o,
});
const EVENTS = [
  ev("e1"),
  ev("e2", { actor: { kind: "external", agentId: "cli", name: "deploy-bot" }, summary: "deploy-bot: Tag a note" }),
  ev("e3", { kind: "app.installed", action: undefined, summary: "Notes installed" }),
];

const page = async (open?: string) => {
  vi.spyOn(api, "activity").mockResolvedValue(EVENTS as never);
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} } as never);
  const actions = vi.spyOn(api, "actions").mockResolvedValue([TAG] as never);
  const invoke = vi.spyOn(api, "invoke");
  const props = { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: open ? { id: open } : {} } as unknown as PageProps;
  await mount(h(ActivityPage, props));
  return { actions, invoke };
};
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

describe("Activity as the call stream (Copy as call)", () => {
  it("with the lab off, nothing changes: no Show commands, no line, no origin, and the catalog is not read", async () => {
    noteWindowCall("inv_e1");
    const { actions } = await page("e1");
    expect(button("Show commands")).toBeUndefined();
    expect(document.querySelector("[data-testid='activity-call']")).toBeNull();
    expect(document.querySelector("[data-call-origin]")).toBeNull();
    expect(actions).not.toHaveBeenCalled();
  });

  it("an action call's sheet gives its line with placeholders, never the values it was given, and says it came from this window", async () => {
    labCopyCall.value = true;
    noteWindowCall("inv_e1");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { invoke } = await page("e1");
    const box = document.querySelector<HTMLElement>("[data-testid='activity-call']");
    expect(box?.textContent).toContain("Run it from a terminal");
    const line = `mini call notes.tag.v1 '{"note":"<note>","color":"<red|blue>"}'`;
    expect(box?.querySelector("code")?.textContent).toBe(line);
    expect(box?.textContent).not.toContain("Dana");
    expect(document.querySelector(".mini-sheet, [role='dialog']")?.textContent ?? document.body.textContent).toContain("Called from this window.");
    act(() => { box?.querySelector<HTMLButtonElement>("button")?.click(); });
    await flush();
    expect(writeText).toHaveBeenCalledWith(line);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("a call from mini call --as-agent is marked Terminal in the list and named on its sheet", async () => {
    labCopyCall.value = true;
    await page("e2");
    const tags = [...document.querySelectorAll("[data-call-origin='terminal']")].map((x) => x.textContent);
    expect(tags).toContain("Terminal");
    expect(document.body.textContent).toContain("Called from a terminal with mini call, as deploy-bot.");
  });

  it("a row that is not an action call has no line", async () => {
    labCopyCall.value = true;
    await page("e3");
    expect(document.querySelector("[data-testid='activity-call']")).toBeNull();
  });

  it("Show commands writes each action call's line under it in the list and runs nothing; pressing again hides them", async () => {
    labCopyCall.value = true;
    const { invoke } = await page();
    expect(document.querySelectorAll("[data-testid='activity-call-line']").length).toBe(0);
    act(() => { button("Show commands")?.click(); });
    await flush();
    expect(callsToggled.value).toBe(true);
    const lines = [...document.querySelectorAll("[data-testid='activity-call-line']")].map((x) => x.textContent);
    expect(lines).toEqual([`mini call notes.tag.v1 '{"note":"<note>","color":"<red|blue>"}'`, `mini call notes.tag.v1 '{"note":"<note>","color":"<red|blue>"}'`]);
    expect(button("Hide commands")?.getAttribute("aria-pressed")).toBe("true");
    act(() => { button("Hide commands")?.click(); });
    await flush();
    expect(document.querySelectorAll("[data-testid='activity-call-line']").length).toBe(0);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("the window notes its own calls", () => {
  it("api.invoke notes the invocation id the host answers with, and nothing else", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "ok", output: { secret: "x" }, invocation: "inv_win" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await api.invoke({ action: "notes.tag.v1", input: {} });
    } finally { vi.unstubAllGlobals(); }
    expect(isWindowCall("inv_win")).toBe(true);
  });
});
