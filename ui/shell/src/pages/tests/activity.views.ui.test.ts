// @vitest-environment happy-dom
// Activity's quick filters and saved views: shown when they apply, kept on this device, renamed, removed and put back.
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
const toast = vi.fn();
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); localStorage.clear(); invalidateLoadCache("activity:"); toast.mockClear(); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ev = (id: string, summary: string, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, at: Date.now() - Number(id) * 60_000, actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" }, appId: "dev.mini.notes", kind: "action.invoke", action: "a", summary, result: "ok", detail: {}, ...o });
const LOG = [ev("1", "Made a note"), ev("2", "Lost a note", { result: "error" }), ev("3", "Opened a site", { result: "denied" }), ev("4", "You wrote", { actor: { kind: "user" } })];
const mount = async (log = LOG, params: Record<string, unknown> = {}) => {
  vi.spyOn(api, "activity").mockResolvedValue(log);
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([]);
  act(() => { render(null, root); });
  act(() => { render(h(ActivityPage, { navigate() {}, openApp() {}, toast, params } as unknown as PageProps), root); });
  await flush();
};
const shown = () => [...root.querySelectorAll("tbody tr")].map((r) => r.children[1]?.textContent);
const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim().startsWith(text) || b.getAttribute("aria-label") === text);
const press = async (text: string) => { const b = button(text); expect(b, text).toBeTruthy(); act(() => { b?.click(); }); await flush(); };
const saved = () => (JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]") as { name: string }[]).map((v) => v.name);

describe("Activity's quick filters", () => {
  it("offers only what is there, with how many, and a second press lets go", async () => {
    await mount();
    expect(button("Did not work")?.textContent).toContain("1");
    expect(button("Your answers")).toBeUndefined();
    await press("Did not work");
    expect(shown()).toEqual(["Lost a note"]);
    await press("Did not work");
    expect(shown()).toHaveLength(4);
  });
  it("says nothing of filters while all is well", async () => {
    await mount([ev("1", "Made a note")]);
    expect(root.querySelector(".act-quick")).toBeNull();
  });
  it("opens on what a link asks for", async () => {
    await mount(LOG, { result: "denied" });
    expect(shown()).toEqual(["Opened a site"]);
  });
});

describe("Activity's saved views", () => {
  it("keeps a search under a name, and brings it back when the page opens again", async () => {
    await mount();
    await press("Did not work");
    expect(button("Save this view"), "a quick filter alone needs no name").toBeUndefined();
    act(() => { const s = root.querySelector<HTMLSelectElement>('select[aria-label="App"]'); if (s) { s.value = "dev.mini.notes"; s.dispatchEvent(new Event("change", { bubbles: true })); } });
    await flush();
    await press("Save this view");
    expect(document.querySelector<HTMLInputElement>(".act-save input")?.value).toBe("Notes, did not work");
    const form = document.querySelector(".act-save form, form.act-save");
    act(() => { form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(saved()).toEqual(["Notes, did not work"]);
    expect(button("Save this view")).toBeUndefined();
    await mount();
    expect(shown()).toHaveLength(4);
    const own = [...root.querySelectorAll<HTMLElement>("button")].filter((b) => b.textContent?.trim() === "Notes, did not work" && b.title === "Your saved view");
    expect(own).toHaveLength(1);
    act(() => { own[0]?.click(); });
    await flush();
    expect(shown()).toEqual(["Lost a note"]);
  });
  it("keeps a quick filter to be told about in one press, and stops telling from its menu", async () => {
    await mount();
    await press("Did not work");
    await press("Tell me about new ones");
    expect(JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]")).toMatchObject([{ name: "Did not work", result: "failed", tell: true }]);
    expect([...root.querySelectorAll(".act-quick button")].filter((b) => b.textContent?.includes("Did not work")), "one chip stands for both").toHaveLength(1);
    await press("More for Did not work");
    await press("Tell me about new ones");
    expect(JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]")[0].tell).toBeUndefined();
  });
  it("opens on the view a message was about", async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ id: "a", name: "Mine", actor: "you", app: "", q: "", range: "30d", result: "all" }]));
    await mount(LOG, { saved: "a", at: 1 });
    expect(shown()).toEqual(["You wrote"]);
  });
  it("is removed from its menu, with Undo", async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ id: "a", name: "Mine", actor: "you", app: "", q: "", range: "30d", result: "all" }]));
    await mount();
    await press("Mine");
    expect(shown()).toEqual(["You wrote"]);
    await press("More for Mine");
    await press("Remove");
    expect(saved()).toEqual([]);
    const undo = toast.mock.calls[0]?.[1] as { run: () => void } | undefined;
    act(() => { undo?.run(); });
    await flush();
    expect(saved()).toEqual(["Mine"]);
  });
});
