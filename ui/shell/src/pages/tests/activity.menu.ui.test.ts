// @vitest-environment happy-dom
// The menu of a line in Activity: narrow to this app or this one, leave an app out and bring it back, more like this.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import { SAVED_KEY } from "../activity/views";
import type { PageProps } from "../common/shell";
import { invalidateLoadCache } from "../common/hooks";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); localStorage.clear(); invalidateLoadCache("activity:"); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ev = (id: string, summary: string, app: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, at: Date.now() - (10 - Number(id)) * 3_600_000 / 10, actor: { kind: "user" }, appId: `dev.mini.${app}`, kind: "action.invoke", action: "a", summary, result: "ok", detail: {}, ...o });
const LOG = [ev("9", "You: Create a note", "notes"), ev("8", "dev.mini.reader: Refresh feeds", "reader", { actor: { kind: "app", appId: "dev.mini.reader" } }), ev("7", "You: Pin a note", "notes"), ev("6", "Agent (r): Create a note", "notes", { actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } })];
const mount = async (params: Record<string, unknown> = {}) => {
  vi.spyOn(api, "activity").mockResolvedValue(LOG);
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast() {}, params } as unknown as PageProps), root); });
  await flush();
};
const lines = () => [...root.querySelectorAll("tbody tr")].map((r) => r.children[1]?.textContent);
const menu = async (el: Element | undefined | null) => { expect(el).toBeTruthy(); act(() => { el?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })); }); await flush(); };
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent?.trim());
const press = async (text: string) => { const b = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((x) => x.textContent?.trim() === text || x.getAttribute("aria-label") === text); expect(b, text).toBeTruthy(); act(() => { b?.click(); }); await flush(); };

describe("The menu of a line in Activity", () => {
  it("offers what narrows from that line, and nothing that is picked already", async () => {
    await mount({ app: "dev.mini.notes" });
    await menu(root.querySelectorAll("tbody tr")[0]);
    expect(items()).toEqual(["Show details", "Only what you did", "More like this", "Make a rule…"]);
  });
  it("leaves a busy app out, says so on a chip, and brings it back", async () => {
    await mount();
    await menu(root.querySelectorAll("tbody tr")[1]);
    await press("Leave out Reader");
    expect(lines()).toEqual(["Create a note", "Pin a note", "Create a note"]);
    expect(root.querySelector(".act-quick")?.textContent).toContain("Without Reader");
    await press("Bring Reader back");
    expect(lines()).toHaveLength(4);
  });
  it("finds the same thing, whoever did it", async () => {
    await mount();
    await menu(root.querySelectorAll("tbody tr")[0]);
    await press("More like this");
    expect(lines()).toEqual(["Create a note", "Create a note"]);
  });
  it("works on the steps of a job, and from the details", async () => {
    await mount({ view: "tasks" });
    await menu(root.querySelectorAll("[data-story-head]")[1]);
    expect(items()).toContain("Leave out Reader");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await flush();
    await press([...root.querySelectorAll("[data-story-head]")].find((x) => x.textContent?.includes("Refresh feeds"))?.textContent?.trim() ?? "");
    await press("Leave out Reader");
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(root.textContent).not.toContain("Refresh feeds");
  });
  it("is kept with a saved view", async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ id: "q", name: "Quiet", actor: "all", app: "", q: "", range: "30d", result: "all", without: ["dev.mini.reader", 7] }]));
    await mount({ saved: "q" });
    expect(lines()).toHaveLength(3);
    expect(root.querySelector(".act-quick")?.textContent).toContain("Quiet");
  });
});
