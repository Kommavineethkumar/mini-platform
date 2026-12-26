// @vitest-environment happy-dom
// "Since you last looked": shown after a real absence, reads as far back as the person left off, narrows the list, and goes when read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { SEEN_KEY } from "../activity/seen";
import type { PageProps } from "../common/shell";
import { invalidateLoadCache } from "../common/hooks";

let root: HTMLElement;
const H = 3_600_000, now = Date.now();
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); localStorage.clear(); invalidateLoadCache("activity:"); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ev = (id: string, ago: number, summary: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, at: now - ago, actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1", appId: "dev.mini.notes", kind: "action.invoke", action: "a", summary, result: "ok", detail: {}, ...o });
const app: Partial<ActivityEvent> = { actor: { kind: "app", appId: "dev.mini.reader" }, appId: "dev.mini.reader", task: undefined };
const LOG = [ev("9", H, "Wrote a note"), ev("8", H + 1, "Read a page", { result: "error" }), ev("7", 2 * H, "You typed", { actor: { kind: "user" }, task: undefined }), ev("6", 3 * H, "Refresh feeds", app), ev("5", 9 * H, "Old thing", app)];
const mount = async (left?: number) => {
  if (left !== undefined) localStorage.setItem(SEEN_KEY, JSON.stringify({ at: now - 4 * H, left }));
  const read = vi.spyOn(api, "activity").mockImplementation(async (f = {}) => LOG.filter((e) => !f.since || e.at >= f.since));
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  act(() => { render(null, root); });
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast() {}, params: {} } as unknown as PageProps), root); });
  await flush();
  return read;
};
const card = () => root.querySelector(".act-catch");
const shown = () => [...root.querySelectorAll("tbody tr")].map((r) => r.children[1]?.textContent);
const press = async (find: string) => { const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes(find) || x.getAttribute("aria-label") === find); expect(b, find).toBeTruthy(); act(() => { b?.click(); }); await flush(); };

describe("Since you last looked", () => {
  it("is not there on the first look, nor after a short break", async () => {
    await mount();
    expect(card()).toBeNull();
    await mount(now - 60_000);
    expect(card()).toBeNull();
  });
  it("sums up what others did, says what went wrong first, and marks it in the list", async () => {
    await mount(now - 4 * H);
    expect(card()?.textContent).toContain("3 things happened without you: 1 agent task and 1 other job");
    expect(card()?.textContent).toContain("1 did not work");
    expect(card()?.querySelectorAll("li")[0]?.textContent).toContain("A task for the agent");
    expect(root.querySelectorAll("tbody .act-new")).toHaveLength(3);
  });
  it("narrows the list to what is new, and back", async () => {
    await mount(now - 4 * H);
    await press("Show only what is new");
    expect(shown()).toEqual(["Wrote a note", "Read a page", "Refresh feeds"]);
    await press("Show everything");
    expect(shown()).toHaveLength(5);
  });
  it("opens a job from the card by task, and a single thing in its details", async () => {
    await mount(now - 4 * H);
    await press("Refresh feeds");
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain("Refresh feeds");
    await press("Close");
    await press("A task for the agent");
    expect(root.querySelector('[data-story-head][aria-expanded="true"]')?.textContent).toContain("A task for the agent");
  });
  it("goes when it has been read, and does not come back", async () => {
    await mount(now - 4 * H);
    await press("Close, I have seen these");
    expect(card()).toBeNull();
    expect(root.querySelector(".act-new")).toBeNull();
    await mount();
    expect(card()).toBeNull();
  });
});
