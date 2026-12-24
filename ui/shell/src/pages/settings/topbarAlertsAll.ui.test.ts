// @vitest-environment happy-dom
// Settings › Notifications › What each app may show: top bar alerts off and on for all the apps or the ones a search shows, with Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { overview } from "../../state/proactive";
import { must } from "../../testSupport";
import { NotificationApps } from "./NotificationApps";

type Alerts = Record<string, { muted?: boolean; urgent?: boolean; off?: string[] }>;
let root: HTMLElement, saved: Alerts, count: number;
const toast = vi.fn();
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name);
const press = (name: string) => act(async () => { must(button(name), name).click(); });
/** What "Change all…" offers now; it is closed again unless something is picked from it. */
const offers = async () => {
  if (!button("Change all…")) return [];
  await press("Change all…");
  const rows = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')).toBeNull());
  return rows;
};
const change = async (name: string) => {
  await press("Change all…");
  await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === name), name).click(); });
};
const OFF = "Turn top bar alerts off", ON = "Turn top bar alerts on";
const apps = () => Array.from({ length: count }, (_, i) => ({
  appId: `app${i + 1}`, name: `App ${i + 1}`, consent: i !== 1, muted: !!saved[`app${i + 1}`]?.muted, live: 0, urgent: { builtIn: false, allowed: false }, dropped: {},
  activities: [{ id: "news", title: "", priority: "normal", triggers: [{ id: "t", key: "news/t", on: "x", minIntervalSec: 60, off: false }] }],
}));
const mount = async (n: number) => {
  count = n;
  await act(async () => { render(h(NotificationApps, { toast }), root); });
  await vi.waitFor(() => expect(root.querySelectorAll("[data-app]").length).toBeGreaterThan(0));
};
beforeEach(() => {
  saved = { app3: { urgent: true, off: ["news/t"] } };
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ "topbar.alerts": saved }));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch) => { saved = (patch as { "topbar.alerts": Alerts })["topbar.alerts"]; return {} as never; });
  vi.spyOn(api, "proactive").mockImplementation(async () => ({ dnd: false, policy: { allowed: true }, apps: apps() }) as never);
  toast.mockClear();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); overview.value = null; vi.restoreAllMocks(); });
const muted = () => Object.keys(saved).filter((k) => saved[k]?.muted).sort();

describe("all top bar alerts at once", () => {
  it("turns a short list off, says how many, and Undo puts each app back", async () => {
    await mount(3);
    expect(await offers()).toEqual([OFF]);
    await change(OFF);
    await vi.waitFor(() => expect(muted()).toEqual(["app1", "app3"])); // app 2 was never allowed
    expect(saved.app3).toMatchObject({ urgent: true, off: ["news/t"] });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith("Top bar alerts from 2 apps are off.", expect.objectContaining({ label: "Undo" })));
    expect(await offers()).toEqual([ON]);
    saved = { ...saved, app2: { urgent: true } }; // chosen elsewhere meanwhile
    await act(async () => { toast.mock.calls[0]?.[1].run(); });
    await vi.waitFor(() => expect(muted()).toEqual([]));
    expect(Object.keys(saved).sort()).toEqual(["app2", "app3"]);
  });

  it("goes only to the apps a search shows, and a long list stays folded with every app off", async () => {
    await mount(14);
    const find = must(root.querySelector<HTMLInputElement>('input[placeholder="Find an app"]'), "find");
    act(() => { find.value = "App 14"; find.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(await offers()).toEqual([]); // one app has its own switch
    act(() => { find.value = "App 1"; find.dispatchEvent(new Event("input", { bubbles: true })); });
    await change(OFF);
    await vi.waitFor(() => expect(muted()).toEqual(["app1", "app10", "app11", "app12", "app13", "app14"]));
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    act(() => { find.value = ""; find.dispatchEvent(new Event("input", { bubbles: true })); });
    await change(OFF);
    await vi.waitFor(() => expect(muted()).toHaveLength(13));
    await vi.waitFor(() => expect(root.querySelectorAll("[data-app]").length).toBeLessThanOrEqual(7));
  });

  it("says why when it could not be saved, and changes nothing", async () => {
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("The disk is full."));
    await mount(3);
    await change(OFF);
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("The disk is full."));
    expect(toast).not.toHaveBeenCalled();
    expect(await offers()).toEqual([OFF]);
  });
});
