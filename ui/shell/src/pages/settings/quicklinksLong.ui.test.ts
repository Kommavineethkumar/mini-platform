// @vitest-environment happy-dom
// Settings › General › Quicklinks with many of them: six, then the rest on a press, a find field, and the row being worked on never
// leaves from under the keyboard. Settings › Notifications › What each app may show: the same list for its apps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { overview } from "../../state/proactive";
import { must } from "../../testSupport";
import { QuicklinksEditor } from "./Quicklinks";
import { NotificationApps } from "./NotificationApps";

let root: HTMLElement;
const save = vi.fn(async (_key: string, _value: unknown) => {});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => { act(() => { const b = must(button(name), name); b.focus(); b.click(); }); await settle(); };
const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const find = (what: string) => must(root.querySelector<HTMLInputElement>(`input[placeholder="${what}"]`), what);

beforeEach(() => { save.mockClear(); vi.spyOn(document, "hasFocus").mockReturnValue(true); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; overview.value = null; vi.restoreAllMocks(); });

describe("quicklinks", () => {
  const mount = async (n: number) => {
    const value = Array.from({ length: n }, (_, i) => ({ title: `Link ${i + 1}`, url: `https://site${i + 1}.example` }));
    act(() => render(h(QuicklinksEditor, { value, save }), root)); await settle();
  };
  const names = () => [...root.querySelectorAll<HTMLInputElement>(".ql-t")].map((i) => i.value);
  const field = (label: string) => must(root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`), label);

  it("a few are only their rows", async () => {
    await mount(6);
    expect(names()).toHaveLength(6);
    expect(root.querySelector('input[placeholder="Find a quicklink"]')).toBeNull();
    expect(button("Show all 6")).toBeUndefined();
  });

  it("shows six and one just added, then all of them", async () => {
    await mount(12);
    expect(names()).toHaveLength(6);
    await press("Add quicklink");
    expect(names()).toEqual(["Link 1", "Link 2", "Link 3", "Link 4", "Link 5", "Link 6", ""]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Quicklink 13 name");
    await press("Show all 13");
    expect(names()).toHaveLength(13);
    expect(document.activeElement).toBe(field("Quicklink 7 name"));
  });

  it("finds one by its name or address, keeps it while its name is changed, and saves the whole list", async () => {
    await mount(12);
    type(find("Find a quicklink"), "site11");
    expect(names()).toEqual(["Link 11"]);
    const name = field("Quicklink 11 name"), address = field("Quicklink 11 address");
    act(() => address.focus());
    type(address, "handbook.example");
    expect(document.activeElement).toBe(address);
    await act(async () => { name.focus(); });
    expect(names()).toEqual(["Link 11"]);
    await act(async () => { must(button("Add quicklink"), "Add").focus(); });
    expect(names()).toEqual(["Link 11"]);
    const saved = save.mock.calls.at(-1)?.[1] as { title: string; url: string }[];
    expect(saved).toHaveLength(12);
    expect(saved[10]).toEqual({ title: "Link 11", url: "https://handbook.example" });
    type(find("Find a quicklink"), "site1");
    expect(names()).toEqual(["Link 1", "Link 10", "Link 12"]);
  });

  it("removes the right one from a narrowed list, and leaves the keyboard on the next", async () => {
    await mount(12);
    type(find("Find a quicklink"), "site1");
    await press("Remove Link 10");
    expect(names()).toEqual(["Link 1", "Link 11", "Link 12"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove Link 11");
    const saved = save.mock.calls.at(-1)?.[1] as { title: string }[] | undefined;
    expect(saved?.map((l) => l.title)).toHaveLength(11);
    expect(saved?.map((l) => l.title)).not.toContain("Link 10");
  });
});

describe("top bar alerts", () => {
  const app = (i: number, muted = false) => ({ appId: `app${i}`, name: `App ${i}`, consent: true, muted, live: 0, urgent: { builtIn: false, allowed: false }, dropped: {}, activities: [{ id: i === 11 ? "build-done" : "news", title: "", priority: "normal", triggers: [{ id: "t", key: `k${i}`, on: "x", minIntervalSec: 60 }] }] });
  const shown = () => [...root.querySelectorAll<HTMLElement>("[data-app]")].map((r) => r.dataset.app);

  it("shows six apps and any that was changed, and finds one by its alert", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "proactive").mockResolvedValue({ dnd: false, policy: { allowed: true }, apps: Array.from({ length: 12 }, (_, i) => app(i + 1, i === 9)) } as never);
    act(() => render(h(NotificationApps, { toast: vi.fn() }), root)); await settle();
    expect(shown()).toEqual(["app1", "app2", "app3", "app4", "app5", "app6", "app10"]);
    expect([...root.querySelectorAll('[role="group"][aria-label="Show"] button')].map((b) => b.textContent)).toEqual(["All12", "On11", "Off1"]);
    type(find("Find an app"), "build");
    expect(shown()).toEqual(["app11"]);
    type(find("Find an app"), "");
    await press("Show all 12");
    expect(shown()).toHaveLength(12);
  });
});
