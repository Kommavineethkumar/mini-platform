// @vitest-environment happy-dom
// Activity by task: jobs opened in place, the same details sheet, the same filters, and the keyboard.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api, type ShellApp } from "../../api/client";
import { apps } from "../../state/store";
import { ActivityPage } from "../activity";
import { VIEW_KEY } from "../activity/view";
import type { PageProps } from "../common/shell";
import { invalidateLoadCache } from "../common/hooks";

let root: HTMLElement;
const openApp = vi.fn();
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); localStorage.removeItem(VIEW_KEY); invalidateLoadCache("activity:"); openApp.mockClear(); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); apps.value = []; vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

const now = Date.now(), agent: ActivityEvent["actor"] = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" };
const ev = (id: string, ago: number, summary: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, at: now - ago, actor: agent, task: "run_1", appId: "dev.mini.notes", kind: "action.invoke", action: "notes.create.v1", summary, result: "ok", detail: {}, ...o });
const LOG = [
  ev("9", 1000, "Rename a note"), ev("8", 2000, "You pinned a note", { actor: { kind: "user" }, task: undefined }),
  ...Array.from({ length: 14 }, (_, i) => ev(`7${String(20 - i)}`, 3000 + i * 1000, `Step ${14 - i}`, i === 7 ? { result: "error" } : {})),
];
const mount = async (params: Record<string, unknown> = { view: "tasks" }) => {
  vi.spyOn(api, "activity").mockResolvedValue(LOG);
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", invocation: "i", output: { runs: [{ id: "run_1", title: "Plan the trip", status: "done" }] } } as never);
  apps.value = [{ id: "dev.mini.agent", enabled: true, manifest: { id: "dev.mini.agent", name: "Agent" } } as unknown as ShellApp];
  act(() => { render(h(ActivityPage, { navigate() {}, openApp, toast() {}, params } as unknown as PageProps), root); });
  await flush();
  return invoke;
};
const heads = () => [...root.querySelectorAll<HTMLElement>("[data-story-head]")];
const steps = () => [...root.querySelectorAll(".act-step-t")].map((x) => x.textContent);
const press = async (el: Element | undefined) => { expect(el).toBeTruthy(); act(() => { (el as HTMLElement).click(); }); await flush(); };
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

describe("Activity by task", () => {
  it("names a run by what it was asked, asks the Agent once, and says what did not work", async () => {
    const invoke = await mount();
    expect(heads()).toHaveLength(2);
    expect(heads()[0]?.textContent).toContain("Plan the trip");
    expect(heads()[0]?.textContent).toContain("15 steps");
    expect(heads()[0]?.textContent).toContain("1 did not work");
    expect(heads()[1]?.textContent).toContain("You pinned a note");
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("opens a long job in the order it happened, with the failed step in sight and the rest a press away", async () => {
    await mount();
    await press(heads()[0]);
    expect(heads()[0]?.getAttribute("aria-expanded")).toBe("true");
    expect(steps()[0]).toBe("Step 1");
    expect(steps()).toContain("Step 7");
    expect(steps()).not.toContain("Step 5");
    await press(button("more steps"));
    expect(steps()).toHaveLength(15);
    expect(steps().at(-1)).toBe("Rename a note");
    await press(button("Open run"));
    expect(openApp).toHaveBeenCalledWith("dev.mini.agent", "main", { run: "run_1" });
  });
  it("opens a step's details, and a job of one thing opens them at once", async () => {
    await mount();
    await press(heads()[1]);
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain("You pinned a note");
  });
  it("moves between jobs and opens them from the keyboard", async () => {
    await mount();
    const key = async (k: string) => { act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
    heads()[0]?.focus();
    await key("ArrowRight");
    expect(heads()[0]?.getAttribute("aria-expanded")).toBe("true");
    await key("ArrowLeft");
    expect(heads()[0]?.getAttribute("aria-expanded")).toBe("false");
    await key("ArrowDown");
    expect(document.activeElement).toBe(heads()[1]);
    expect(heads().map((x) => x.tabIndex)).toEqual([-1, 0]);
  });
  it("is one press from the list, and is remembered", async () => {
    await mount({});
    expect(root.querySelector("tbody")).toBeTruthy();
    await press([...root.querySelectorAll("button, [role=radio]")].find((b) => b.textContent === "By task"));
    expect(heads()).toHaveLength(2);
    expect(localStorage.getItem(VIEW_KEY)).toBe("tasks");
  });
});
