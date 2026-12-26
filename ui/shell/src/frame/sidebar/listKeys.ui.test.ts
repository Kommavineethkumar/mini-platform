// @vitest-environment happy-dom
// The keys of listKeys.ts in the sidebar's lists: letters go to a name, Left and Right go out to a heading and in under it, Delete closes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { DEFAULT_LAYOUT, folded, now, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { labProjects } from "../../state/labSignals";
import { clearPicked, togglePicked } from "../../state/makeStack";
import { resetOpenAppsForTest } from "../../state/openApps";
import { must } from "../../testSupport";
import { Sidebar } from "../Sidebar";
import { sidebarCommand } from "./commands";
import { resetTypingForTest } from "./listKeys";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => ({})) }));
const at = (hour: number) => new Date(2026, 10, 10, hour).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id, kind: "tab", title: id, lastActiveAt: at(14), ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } });

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  root = document.createElement("div"); document.body.appendChild(root);
  resetOpenAppsForTest(); resetTypingForTest();
  apps.value = [app("dev.mini.browser", "Browser"), app("notes", "Notes")] as never;
  layout.value = { mode: 2, items: [{ id: "b", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "n", appId: "notes", viewId: "main", slot: "pane" }] };
  focusedId.value = "b"; winW.value = 1200; folded.value = new Set(); now.value = at(15);
  sidebarLayout.value = "browser";
  sidebarEntries.value = [tab("Docs", { state: { active: true } }), tab("Mail"), tab("Maps"), tab("Émile"), tab("Trip", { group: { id: "g", title: "Travel" } }), tab("Hotels", { group: { id: "g", title: "Travel" } })];
  act(() => render(h(Sidebar, { sheet: false }), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); clearPicked(); labProjects.value = false; toasts.value = [];
  sidebarEntries.value = []; sidebarLayout.value = DEFAULT_LAYOUT; resetOpenAppsForTest();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const press = (key: string, o: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
  act(() => { document.activeElement?.dispatchEvent(ev); });
  return ev;
};
const row = (title: string) => must([...root.querySelectorAll<HTMLElement>("nav .sb-r")].find((el) => el.querySelector(".t")?.textContent === title), `row ${title}`);
const go = (title: string) => act(() => row(title).focus());
const here = () => document.activeElement?.querySelector(".t, .grow")?.textContent;

it("letters go to the next name that starts with them, whatever the accents, and the same letter goes on to the next one", () => {
  vi.useFakeTimers();
  try {
    go("Docs");
    press("m"); expect(here()).toBe("Mail");
    vi.advanceTimersByTime(600);
    press("m"); expect(here()).toBe("Maps");
    vi.advanceTimersByTime(600);
    press("e"); expect(here()).toBe("Émile");
    vi.advanceTimersByTime(600);
    press("m"); press("a"); press("p"); expect(here()).toBe("Maps");
    vi.advanceTimersByTime(600);
    // Nothing starts with it: the keyboard stays, and the key is left for others.
    expect(press("z").defaultPrevented).toBe(false); expect(here()).toBe("Maps");
    expect(press("m", { ctrlKey: true }).defaultPrevented).toBe(false); expect(here()).toBe("Maps");
  } finally { vi.useRealTimers(); }
});

it("P on a row stays with projects while they are on, and is a letter once a name is being typed", () => {
  labProjects.value = true;
  sidebarEntries.value = [tab("Docs"), tab("Paper"), tab("Open house")];
  act(() => render(h(Sidebar, { sheet: false }), root));
  go("Docs");
  press("p"); expect(here()).toBe("Docs");
  press("o"); press("p"); expect(here()).toBe("Open house");
});

it("Left goes out to the group, the app and the section, and Right goes in", () => {
  go("Hotels");
  press("ArrowLeft"); expect(here()).toBe("Travel");
  press("ArrowRight"); expect(["Trip", "Hotels"]).toContain(here()); // open already: in to its first row
  go("Mail"); // after the group's rows or before, a tab of its own is under the app
  press("ArrowLeft"); expect(here()).toBe("Browser");
  press("ArrowRight"); expect(document.activeElement?.closest(".sb-appitems")).not.toBeNull();
  go("Browser");
  press("ArrowLeft"); expect(root.querySelector(".sb-appitems")).toBeNull(); // an open one folds first
  press("ArrowLeft"); expect(here()).toBe("Open apps");
  press("ArrowRight"); expect(here()).toBe("Browser");
});

it("Delete closes the row, all of the picked tabs from one of them, and an open app; never on a held key or a row's small button", async () => {
  go("Mail");
  press("Delete", { repeat: true });
  expect(sidebarCommand).not.toHaveBeenCalled();
  expect(press("Delete").defaultPrevented).toBe(true);
  expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "Mail" }), "close");
  vi.mocked(sidebarCommand).mockClear();
  act(() => { for (const id of ["Docs", "Maps"]) togglePicked(must(sidebarEntries.value.find((e) => e.id === id), id)); });
  go("Maps"); press("Delete");
  await act(async () => { await Promise.resolve(); });
  await vi.waitFor(() => expect(vi.mocked(sidebarCommand).mock.calls.map(([e, cmd]) => `${cmd} ${e.id}`).sort()).toEqual(["close Docs", "close Maps"]));
  vi.mocked(sidebarCommand).mockClear();
  act(() => must(row("Mail").closest(".sb-item")?.querySelector<HTMLElement>(".sb-x"), "Close").focus());
  press("Delete");
  expect(sidebarCommand).not.toHaveBeenCalled();
  go("Notes"); press("Delete");
  expect(layout.value.items.some((i) => i.appId === "notes")).toBe(false);
  expect(toasts.value.at(-1)?.text ?? "").toContain("Closed Notes");
});

it("the row's menu says the key beside Close", () => {
  act(() => { row("Mail").closest(".sb-item")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })); });
  const close = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent?.startsWith("Close"));
  expect(close?.textContent).toContain("Del");
});
