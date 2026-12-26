// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, type ShellApp } from "../../api/client";
import { emptyLayout } from "../../state/layout";
import { activeContext, apps, contexts, layout } from "../../state/store";
import { LibraryPage } from "../library";
import { flush, must, useLibraryEnv } from "../tests/library.fixture";

const env = useLibraryEnv();
const app = (name: string, o: Partial<ShellApp> = {}): ShellApp => ({
  id: `dev.test.${name.toLowerCase()}`, version: "1.0.0", source: "local", sha256: name, scope: { kind: "user" }, enabled: true, required: false, installedAt: 1,
  manifest: { id: `dev.test.${name.toLowerCase()}`, name, description: "", publisher: { name: "Test" }, capabilities: [], views: [{ id: "main", title: name }] }, ...o,
} as unknown as ShellApp);

const toast = vi.fn(), navigate = vi.fn();
let list: ShellApp[] = [];
const put = (next: ShellApp[]) => { list = next; apps.value = next; };
const ID = (n: string) => `dev.test.${n.toLowerCase()}`;

beforeEach(() => {
  toast.mockReset(); navigate.mockReset();
  layout.value = emptyLayout();
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
  vi.spyOn(api, "usage").mockResolvedValue({ enabled: true, windowDays: 7, apps: [{ app: ID("Bills"), opens: 2 }] } as never);
  vi.spyOn(api, "apps").mockImplementation(async () => list as never);
  vi.spyOn(api, "enable").mockImplementation(async (id, on) => { put(list.map((a) => (a.id === id ? { ...a, enabled: on } : a))); return undefined as never; });
  vi.spyOn(api, "app").mockImplementation(async (id) => { const a = list.find((x) => x.id === id); if (!a) throw new Error("gone"); return { ...a, grants: [], settings: {}, uninstallReview: { keep: `keep-${id}-${list.length}`, purge: `purge-${id}-${list.length}` } } as never; });
  put([app("Agent", { required: true }), app("Bills"), app("Focus"), app("Notes"), app("Tables", { enabled: false })]);
});

const show = async () => {
  await act(async () => render(h(LibraryPage, { params: { tab: "installed" }, navigate, openApp: vi.fn(), toast }), env.root));
  await act(() => flush());
};
const buttons = (within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")];
const press = async (text: string, within: ParentNode = document) => { const b = must(buttons(within).find((x) => x.textContent?.trim().startsWith(text) || x.getAttribute("aria-label") === text)); await act(async () => { b.click(); }); await act(() => flush()); };
const row = (n: string) => must(env.root.querySelector(`[data-app-row="${ID(n)}"]`)?.closest("tr"));
const click = (n: string, o: MouseEventInit = {}) => act(() => { row(n).dispatchEvent(new MouseEvent("click", { bubbles: true, ...o })); });
const key = (el: EventTarget, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const shown = () => [...env.root.querySelectorAll<HTMLElement>("[data-app-row]")].map((r) => r.dataset.appRow?.slice(9));
const picked = () => [...env.root.querySelectorAll<HTMLElement>("[data-app-row]")].filter((r) => r.querySelector<HTMLInputElement>("input")?.checked).map((r) => r.dataset.appRow?.slice(9));
const bar = () => env.root.querySelector<HTMLElement>(".lib-tidy");
const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"]'));

describe("Library › Installed, several at once", () => {
  it("shows only the apps a chip holds, and says so when it empties", async () => {
    await show();
    await press("Turned off");
    expect(shown()).toEqual(["tables"]);
    expect(env.root.querySelector('[data-testid="installed-count"]')?.textContent).toBe("1 of 5 apps");
    await act(async () => { await api.enable(ID("Tables"), true); });
    expect(env.root.textContent).toContain("No apps are turned off");
    await press("Show all apps");
    expect(shown()).toHaveLength(5);
  });

  it("selects by row, by range and by key, never a required app, and opens no settings", async () => {
    await show();
    await press("Select apps");
    await click("Agent"); await click("Bills"); await click("Notes", { shiftKey: true });
    expect(picked()).toEqual(["bills", "focus", "notes"]);
    expect(row("Agent").querySelector("input")?.disabled).toBe(true);
    expect(row("Agent").textContent).toContain("Required by your organisation");
    await key(row("Bills"), " ");
    expect(picked()).toEqual(["focus", "notes"]);
    await act(() => row("Notes").focus());
    await key(row("Notes"), "ArrowDown", { shiftKey: true });
    expect(picked()).toEqual(["focus", "notes", "tables"]);
    expect(document.activeElement).toBe(row("Tables"));
    expect(navigate).not.toHaveBeenCalled();
    await key(row("Tables"), "Escape");
    expect(bar()).toBeNull();
    await click("Notes");
    expect(navigate).toHaveBeenCalledWith("library", { appId: ID("Notes") });
  });

  it("counts a selected app that a search hides, and Select all shown leaves out what cannot be selected", async () => {
    await show();
    await press("Select apps"); await press("Select all shown");
    expect(bar()?.textContent).toContain("4 selected");
    await act(() => { const i = must(env.root.querySelector<HTMLInputElement>(".lib-search input")); i.value = "Notes"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(bar()?.textContent).toContain("4 selected, 3 not shown");
  });

  it("turns off, names the one that could not be and keeps it selected, and Undo turns back on only what it turned off", async () => {
    vi.mocked(api.enable).mockImplementationOnce(async () => { throw new Error("It is saving."); });
    await show();
    await press("Select apps"); await click("Bills"); await click("Focus"); await click("Notes");
    await press("Turn off 3 apps");
    expect(toast).toHaveBeenLastCalledWith("2 turned off, Bills could not be.", expect.objectContaining({ label: "Undo" }), "error");
    expect(picked()).toEqual(["bills"]);
    expect(bar()?.textContent).toContain("Bills: It is saving.");
    vi.mocked(api.enable).mockClear();
    await act(async () => { toast.mock.lastCall?.[1].run(); }); await act(() => flush());
    expect(vi.mocked(api.enable).mock.calls).toEqual([[ID("Focus"), true], [ID("Notes"), true]]);
    expect(toast).toHaveBeenLastCalledWith("2 turned on", undefined, undefined);
  });

  it("asks once for them all, then uninstalls one at a time with a fresh proof for each", async () => {
    const un = vi.spyOn(api, "uninstallReviewed").mockImplementation(async (id, _s, _p, purge) => {
      if (id === ID("Focus")) return { removed: id, scope: { kind: "user" }, purged: !purge } as never; // an answer that does not match
      put(list.filter((a) => a.id !== id));
      return { removed: id, scope: { kind: "user" }, purged: purge } as never;
    });
    await show();
    await press("Select apps"); await click("Bills"); await click("Focus"); await click("Notes");
    await press("Uninstall…", must(bar()));
    expect([...dialog().querySelectorAll(".lib-going li")].map((l) => l.textContent)).toEqual(["Bills", "Focus", "Notes"]);
    expect(dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]?.checked).toBe(true);
    expect(un).not.toHaveBeenCalled();
    await press("Uninstall 3 apps", dialog());
    expect(un.mock.calls).toEqual([
      [ID("Bills"), "user", `keep-${ID("Bills")}-5`, false], [ID("Focus"), "user", `keep-${ID("Focus")}-4`, false], [ID("Notes"), "user", `keep-${ID("Notes")}-4`, false]]);
    expect(document.querySelector('[role="dialog"]:not([data-exit])')).toBeNull();
    expect(toast).toHaveBeenLastCalledWith("2 uninstalled, Focus could not be. Their data is kept for 30 days.", undefined, "error");
    expect(shown()).toEqual(["agent", "focus", "tables"]);
    expect(picked()).toEqual(["focus"]);
  });

  it("deletes the data only when that was chosen", async () => {
    const un = vi.spyOn(api, "uninstallReviewed").mockImplementation(async (id, _s, _p, purge) => { put(list.filter((a) => a.id !== id)); return { removed: id, scope: { kind: "user" }, purged: purge } as never; });
    await show();
    await press("Select apps"); await click("Bills"); await click("Notes");
    await press("Uninstall…", must(bar()));
    await act(() => { must(dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]).click(); });
    await press("Uninstall 2 apps and delete data", dialog());
    expect(un.mock.calls.map((c) => [c[2], c[3]])).toEqual([[`purge-${ID("Bills")}-5`, true], [`purge-${ID("Notes")}-4`, true]]);
    expect(toast).toHaveBeenLastCalledWith("2 uninstalled. Their data was deleted.", undefined, undefined);
  });

  it("stops where it is when the workspace changes", async () => {
    const before = contexts.peek();
    const un = vi.spyOn(api, "uninstallReviewed").mockImplementation(async (id, _s, _p, purge) => {
      contexts.value = { local: { workspaces: [] }, accounts: [], active: { workspace: "other" } } as never;
      return { removed: id, scope: { kind: "user" }, purged: purge } as never;
    });
    await show();
    await press("Select apps"); await click("Bills"); await click("Notes");
    await press("Uninstall…", must(bar()));
    await press("Uninstall 2 apps", dialog());
    expect(activeContext.peek()?.workspace).toBe("other");
    expect(un).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenLastCalledWith("Bills uninstalled. Its data is kept for 30 days. Mini stopped there, because you left this list.", undefined, undefined);
    expect(bar()).toBeNull();
    contexts.value = before;
  });
});
