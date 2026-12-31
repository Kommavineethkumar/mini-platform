// @vitest-environment happy-dom
// The details sheet: previous and next, what happened around it, the same thing before, and copying.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import type { PageProps } from "../common/shell";
import { invalidateLoadCache } from "../common/hooks";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); localStorage.clear(); invalidateLoadCache("activity:"); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ev = (id: string, summary: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, at: Date.now() - (10 - Number(id)) * 60_000, actor: { kind: "user" }, appId: "dev.mini.notes", kind: "action.invoke", action: "notes.create.v1", summary, result: "ok", detail: {}, ...o });
const LOG = [ev("9", "You: Create a note"), ev("8", "You: Pin a note", { action: "notes.pin.v1" }), ev("7", "You: Create a note", { result: "error" }), ev("6", "Clean up", { actor: { kind: "system" }, appId: undefined, action: undefined })];
const mount = async (params: Record<string, unknown>) => {
  vi.spyOn(api, "activity").mockImplementation(async (f = {}) => LOG.filter((e) => (!f.app || e.appId === f.app) && (!f.q || e.action === f.q)));
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast() {}, params } as unknown as PageProps), root); });
  await flush();
};
const sheet = () => root.querySelector<HTMLElement>('[role="dialog"]');
const title = () => sheet()?.querySelector(".tt")?.textContent;
const press = async (find: string) => { const b = [...(sheet()?.querySelectorAll("button") ?? [])].find((x) => x.textContent?.includes(find) || x.getAttribute("aria-label") === find); expect(b, find).toBeTruthy(); act(() => { b?.click(); }); await flush(); };

describe("Activity's details sheet", () => {
  it("goes to the next and the previous in the list, by button and by key, and stops at the end", async () => {
    await mount({ id: "9" });
    expect(sheet()?.textContent).toContain("1 of 4");
    await press("Next");
    expect(title()).toBe("Pin a note");
    act(() => { sheet()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
    await flush();
    expect(title()).toBe("Create a note");
    expect(sheet()?.querySelector<HTMLButtonElement>('[aria-label="Previous"]')?.disabled).toBe(true);
  });
  it("shows what happened around it, and opens one of those", async () => {
    await mount({ id: "8" });
    expect([...(sheet()?.querySelectorAll(".act-around li") ?? [])].map((x) => (x.querySelector(".act-near-t > span") ?? x.querySelectorAll("span")[1])?.textContent)).toEqual(["Clean up", "Create a note", "Pin a note", "Create a note"]);
    await press("Clean up");
    expect(title()).toBe("Clean up");
  });
  it("says how the same thing went before, and shows them in the list", async () => {
    await mount({ id: "9" });
    expect(sheet()?.textContent).toContain("2 times in the last 90 days, 1 did not work.");
    await press("Show them in the list");
    expect(sheet()).toBeNull();
    expect(root.querySelector<HTMLInputElement>('input[placeholder="Search activity"]')?.value).toBe('"Create a note"'); // these words as they stand, not each on its own
    expect(root.querySelectorAll("tbody tr")).toHaveLength(2);
  });
  it("copies the words the sheet shows", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    await mount({ id: "7" });
    await press("Copy details");
    expect(write.mock.calls[0]?.[0]).toMatch(/^Create a note\nWhen: .+\nWho: You\nApp: Notes\nResult: Failed/);
  });
});
