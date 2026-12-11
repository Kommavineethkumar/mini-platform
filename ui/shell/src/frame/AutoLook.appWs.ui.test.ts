// @vitest-environment happy-dom
// Flow SET-15 in the UI (frame/AutoLook.tsx): the rule editor offers Focused app and Workspace, lists the apps and workspaces
// the shell already holds, starts on the focused app and the active workspace, and saves the rule with the name it showed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { setAppearanceDepsForTests } from "../state/appearance";
import { AUTO_LS, OFF, autoPref } from "../state/autoLook";
import { resetAutoLookForTests } from "../state/autoLookRuntime";
import { apps, contexts } from "../state/store";
import { AutoLookSection } from "./AutoLook";

let root: HTMLDivElement;
const q = <T extends HTMLElement = HTMLElement>(s: string): T => { const el = root.querySelector<T>(s); if (!el) throw new Error(`missing ${s}`); return el; };
const btn = (text: string): HTMLButtonElement => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === text || x.getAttribute("aria-label") === text); if (!b) throw new Error(`missing ${text}`); return b; };
const input = (el: HTMLSelectElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); });
const submit = () => act(() => { q<HTMLFormElement>('form[aria-label="New rule"]').dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  setAppearanceDepsForTests({ save: async () => ({}) });
  resetAutoLookForTests(); localStorage.removeItem(AUTO_LS); autoPref.value = OFF;
  apps.value = [app("dev.mini.terminal", "Terminal"), app("dev.mini.reader", "Reader")];
  contexts.value = { local: [{ id: "personal", name: "Personal" }, { id: "ws_eng", name: "Engineering" }], accounts: [], active: { workspace: "ws_eng" } };
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks();
  resetAutoLookForTests(); autoPref.value = OFF; apps.value = []; contexts.value = null;
});

describe("App and Workspace rules in the editor", () => {
  it("adds a Focused app rule, named after the app", () => {
    act(() => render(h(AutoLookSection, {}), root));
    act(() => btn("Add rule").click());
    input(q<HTMLSelectElement>("#qs-auto-new-when"), "app");
    const pick = q<HTMLSelectElement>("#qs-auto-new-app");
    expect([...pick.options].map((o) => o.textContent)).toEqual(["Reader", "Terminal"]);
    input(pick, "dev.mini.reader");
    input(q<HTMLSelectElement>("#qs-auto-new-look"), "theme:light");
    submit();
    expect(autoPref.value.enabled).toBe(true);
    expect(autoPref.value.rules[0]).toMatchObject({ when: { kind: "app", app: "dev.mini.reader", label: "Reader" }, look: { theme: "light" } });
    expect(q("ol.al-list").textContent).toContain("App: Reader");
  });

  it("adds a Workspace rule that starts on the active workspace", () => {
    act(() => render(h(AutoLookSection, {}), root));
    act(() => btn("Add rule").click());
    input(q<HTMLSelectElement>("#qs-auto-new-when"), "workspace");
    const pick = q<HTMLSelectElement>("#qs-auto-new-ws");
    expect(pick.value).toBe("ws_eng");
    expect([...pick.options].map((o) => o.textContent)).toEqual(["Personal", "Engineering"]);
    submit();
    expect(autoPref.value.rules[0]).toMatchObject({ when: { kind: "workspace", workspace: "ws_eng", label: "Engineering" }, look: { theme: "dark" } });
    expect(q("ol.al-list").textContent).toContain("Workspace: Engineering");
  });

  it("keeps a rule's workspace listed when this Mini no longer has it", () => {
    autoPref.value = { enabled: true, rules: [{ id: "old", when: { kind: "workspace", workspace: "ws_gone", label: "Old team" }, look: { theme: "dark" } }] };
    act(() => render(h(AutoLookSection, {}), root));
    act(() => btn("Edit Dark · Workspace: Old team").click());
    const pick = q<HTMLSelectElement>("#qs-auto-e0-ws");
    expect(pick.value).toBe("ws_gone");
    expect([...pick.options].map((o) => o.textContent)).toContain("Old team (not here now)");
  });
});
