// @vitest-environment happy-dom
// Move tabs to another workspace from the sidebar and the palette (labs.pagesacross): where the row shows, what crosses, what the toast says
// when something stops on the way, and Undo. Both Browsers here are their own code (apps/browser core/across.ts) over plain tab lists;
// what is faked is the host between them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import type { Context } from "@mini/types";
import { readAcross, readReceipt, receiveTabs, stillGiven, tabsToGive, takeBack } from "../../../../../apps/browser/src/core/across";
import type { ProjectProfile } from "../../../../../apps/browser/src/core/identity";
import type { Tab, TabsState } from "../../../../../apps/browser/src/core/types";
import { api } from "../../api/client";
import { labPagesAcross } from "../../state/labSignals";
import { clearPicked, pickedRows } from "../../state/makeStack";
import { loadOtherApps, resetOtherWorkspaceForTests } from "../../state/otherWorkspace";
import { acrossPick, acrossTargets, readMayLeave } from "../../state/pagesAcross";
import { RECEIVE_ACTION, RECEIVE_UNDO_ACTION } from "../../state/pagesAcrossWords";
import { entries, folded, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, contexts, focusedId, layout, toasts } from "../../state/store";
import { must } from "../../testSupport";
import { paletteCommands, runCommand } from "../commands";
import { ArcList } from "./Arc";
import { sidebarCommand } from "./commands";
import { AcrossPickMount } from "./AcrossMenu";
import { EntryMenu, EntryRow, type MenuAt } from "./rows";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
// Hiding a row until its app answers outlives a test by its timer.
vi.mock("../../state/sidebar", async (orig) => ({ ...(await orig<typeof import("../../state/sidebar")>()), hideOptimistically: vi.fn() }));

const B = "dev.mini.browser";
const HERE = "local:me", WORK: Context = { account: "acc", org: "org", workspace: "acc/work" }, HOME: Context = { workspace: "local:home" };
const browser = (extra: object = {}) => ({ id: B, enabled: true, scope: { kind: "user" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main", title: "Browser", slots: ["pane"] }], actions: [{ id: RECEIVE_ACTION }] }, ...extra }) as never;
const tree = (o: { active?: Context; home?: boolean } = {}) => ({
  active: o.active ?? { workspace: HERE }, local: [{ id: HERE, name: "Personal" }, ...(o.home ? [{ id: HOME.workspace, name: "Home" }] : [])],
  accounts: [{ id: "acc", portalUrl: "https://portal.example", user: { id: "u", name: "Asha", email: "a@example.com" }, orgs: [{ id: "org", name: "Acme", workspaces: [{ id: WORK.workspace, name: "Work", projects: [] }] }] }],
}) as never;

const tab = (id: string, o: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: `Tab ${id}`, group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
const acme: ProjectProfile = { key: "acme-1", projectId: "prj_acme", name: "Acme launch", createdAt: 1 };

/** Two workspaces' Browsers. `here` is published as the sidebar's rows. */
let here: TabsState, there: TabsState, profilesThere: ProjectProfile[], ring: Tab[], n: number;
const CLOSE_GROUP = [{ id: "renameGroup", label: "Rename group…" }, { id: "closeGroup", label: "Close group", destructive: true }];
const publish = () => {
  sidebarEntries.value = here.tabs.map((t, order): SbEntry => {
    const g = here.groups.find((x) => x.id === t.group);
    return { appId: B, id: t.id, kind: "tab", title: t.name ?? t.title, order, ...(t.private ? { private: true } : { url: t.url }), ...(t.agent ? { state: { agent: true } } : { state: { active: t.id === here.activeId } }), ...(g ? { group: { id: g.id, title: g.name }, actions: CLOSE_GROUP } : {}) };
  });
};
const set = (tabs: Tab[], o: Partial<TabsState> = {}) => { here = { tabs, groups: [], activeId: tabs[0]?.id ?? null, rev: 1, ...o }; publish(); };
let duringCall: (() => void) | undefined;
async function hereBrowser(_e: unknown, cmd: string, x: Record<string, unknown> = {}): Promise<unknown> {
  if (cmd !== "action") return { ok: true };
  if (x.action === "across:give") return { ok: true, given: tabsToGive(here, x.ids as string[], [acme], true) };
  if (x.action === "across:close") {
    const urls = new Map((x.tabs as { id: string; url: string }[]).map((t) => [t.id, t.url]));
    const go = here.tabs.filter((t) => urls.has(t.id) && stillGiven(t, urls.get(t.id) ?? ""));
    ring.push(...go);
    set(here.tabs.filter((t) => !go.includes(t)), { groups: here.groups });
    return { ok: true, closed: go.map((t) => t.id) };
  }
  if (x.action === "across:back") {
    const back = ring.filter((t) => (x.ids as string[]).includes(t.id));
    ring = ring.filter((t) => !back.includes(t));
    set([...here.tabs, ...back], { groups: here.groups, activeId: (x.front as string) ?? here.activeId });
    return { ok: true, back: back.map((t) => t.id) };
  }
  return { ok: true };
}
const invoke = vi.fn(async (r: { action: string; input?: unknown; context?: Context }): Promise<unknown> => {
  const env = { now: 500, id: (p: string) => `${p}_new${++n}` };
  const input = JSON.parse(JSON.stringify(r.input)) as Record<string, unknown>;
  let output: unknown;
  if (r.action === RECEIVE_ACTION) {
    const tabs = readAcross(input.tabs);
    if (typeof tabs === "string") throw new Error(tabs);
    const got = receiveTabs(there, tabs, profilesThere, env);
    there = got.state; output = got.receipt;
  } else if (r.action === RECEIVE_UNDO_ACTION) {
    const receipt = readReceipt(input);
    if (typeof receipt === "string") throw new Error(receipt);
    const { state, ...rest } = takeBack(there, receipt);
    there = state; output = rest;
  }
  duringCall?.();
  return { status: "ok", output };
});

const flush = () => act(async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); });
let root: HTMLElement;
function Host() {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  return h("aside", { class: "sidebar" },
    h(Fragment, null, ...entries.value.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: setMenu, sibs: "thread:tabs" }))),
    menu ? h(EntryMenu, { m: menu, onClose: () => setMenu(null), onSnooze: () => {} }) : null, h(AcrossPickMount, {}));
}
const draw = () => act(() => render(h(Host, {}), root));
const item = (id: string) => must(root.querySelector<HTMLElement>(`[data-entry="${B}\u001f${id}"]`), id);
const rightClick = (id: string) => act(() => { item(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 9, clientY: 9 })); });
const menu = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const words = () => menu().map((m) => m.textContent?.trim() ?? "");
const press = async (text: string) => { await act(async () => { must(menu().find((m) => m.textContent?.trim() === text), text).click(); }); await flush(); };
const said = () => must(toasts.value.at(-1), "a toast");
const undo = async () => { await act(async () => { said().onAction?.(); }); await flush(); };
const titles = (s: TabsState) => s.tabs.map((t) => t.title);

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  ring = []; n = 0; duringCall = undefined; profilesThere = [];
  there = { tabs: [tab("w", { title: "Theirs" })], groups: [], activeId: "w", rev: 1 };
  vi.mocked(sidebarCommand).mockImplementation(hereBrowser as never);
  invoke.mockClear();
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  vi.spyOn(api, "shellApps").mockResolvedValue([browser()]);
  vi.spyOn(api, "policyIn").mockResolvedValue({ org: "org", policy: {} } as never);
  resetOtherWorkspaceForTests();
  apps.value = [browser()]; contexts.value = tree(); toasts.value = [];
  layout.value = { mode: 1, items: [{ id: "v", appId: B, viewId: "main", slot: "pane" }] }; focusedId.value = "v";
  set([tab("a"), tab("b"), tab("c")]);
  labPagesAcross.value = true;
  await flush();
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); clearPicked(); acrossPick.value = null; folded.value = new Set();
  labPagesAcross.value = false; sidebarEntries.value = []; apps.value = []; contexts.value = null; toasts.value = []; layout.value = { mode: 1, items: [] };
  vi.restoreAllMocks();
});

describe("where it is offered", () => {
  it("names the one other workspace", () => { draw(); rightClick("a"); expect(words()).toContain("Move to Work"); });
  it("is not there with the lab off, and then no other workspace is asked anything", async () => {
    labPagesAcross.value = false;
    vi.mocked(api.shellApps).mockClear(); vi.mocked(api.policyIn).mockClear();
    draw(); rightClick("a");
    await flush();
    expect(words().join()).not.toContain("Move to");
    expect(paletteCommands().some((c) => c.name.startsWith("across."))).toBe(false);
    expect(api.shellApps).not.toHaveBeenCalled();
    expect(api.policyIn).not.toHaveBeenCalled();
  });
  it("is not there with no other workspace, or when the Browser there is missing, off or too old", async () => {
    draw();
    for (const list of [[], [browser({ enabled: false })], [browser({ manifest: { name: "Browser", capabilities: [], views: [], actions: [] } })]]) {
      vi.mocked(api.shellApps).mockResolvedValue(list);
      await act(() => loadOtherApps(WORK));
      expect(acrossTargets.value).toEqual([]);
      rightClick("a");
      expect(words().join()).not.toContain("Move to");
    }
    vi.mocked(api.shellApps).mockResolvedValue([browser()]);
    await act(() => loadOtherApps(WORK));
    expect(acrossTargets.value).toHaveLength(1);
    act(() => { contexts.value = { active: { workspace: HERE }, local: [{ id: HERE, name: "Personal" }], accounts: [] } as never; });
    expect(acrossTargets.value).toEqual([]);
  });
  it("is not on a private or agent tab, or one with no web page", () => {
    set([tab("p", { private: true }), tab("g", { agent: true }), tab("n", { url: "mini://newtab" })]);
    draw();
    for (const id of ["p", "g", "n"]) { rightClick(id); expect(words().join(), id).not.toContain("Move to"); }
  });
  it("is not offered out of a team whose organisation keeps its data in its apps, nor while that is not known", async () => {
    vi.mocked(api.policyIn).mockRejectedValue(new Error("away"));
    await act(async () => { contexts.value = tree({ active: { ...WORK } }); });
    await flush();
    expect(acrossTargets.value).toEqual([]);
    vi.mocked(api.policyIn).mockResolvedValue({ org: "org", policy: {} } as never);
    await act(async () => { await readMayLeave(WORK); });
    expect(acrossTargets.value.map((w) => w.label)).toEqual(["Personal"]);
    vi.mocked(api.policyIn).mockResolvedValue({ org: "org", policy: { data: { allowExport: false } } } as never);
    await act(async () => { await readMayLeave(WORK); });
    expect(acrossTargets.value).toEqual([]);
  });
});

describe("moving", () => {
  it("adds it there and then closes it here, with one toast that undoes it or goes there", async () => {
    draw(); rightClick("a");
    await press("Move to Work");
    expect(invoke.mock.calls.map(([r]) => [r.action, r.context])).toEqual([[RECEIVE_ACTION, WORK]]);
    expect(titles(there)).toEqual(["Theirs", "Tab a"]);
    expect(there.activeId).toBe("w");
    expect(titles(here)).toEqual(["Tab b", "Tab c"]);
    expect(toasts.value).toHaveLength(1);
    expect(said()).toMatchObject({ text: "Moved “Tab a” to Work.", action: "Undo", undo: true, second: { label: "Open Work" } });

    await undo();
    expect(titles(there)).toEqual(["Theirs"]);
    expect(titles(here).sort()).toEqual(["Tab a", "Tab b", "Tab c"]);
    expect(here.activeId).toBe("a");
    expect(toasts.value.filter((t) => t.icon === "warn")).toEqual([]);
  });
  it("moves the picked tabs together, in order, and counts only the ones that can go", async () => {
    draw();
    for (const id of ["c", "a"]) act(() => { must(item(id).querySelector(".sb-r")).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
    rightClick("a");
    await press("Move 2 tabs to Work");
    expect(titles(there)).toEqual(["Theirs", "Tab a", "Tab c"]);
    expect(said().text).toBe("Moved 2 tabs to Work.");
    expect(pickedRows.value.size).toBe(0);
  });
  it("moves a whole group from its heading, and makes it again there", async () => {
    set([tab("a", { group: "g1" }), tab("b", { group: "g1" }), tab("c")], { groups: [{ id: "g1", name: "Trip", color: "#c2477d", collapsed: false }], activeId: "c" });
    act(() => render(h("aside", { class: "sidebar" }, h(ArcList, { onMenu: () => {} })), root));
    act(() => { must(root.querySelector(".sb-folder"), "folder").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(words()).toEqual(["Rename group…", "Collapse", "Move group to Work", "Close group"]);
    await press("Move group to Work");
    expect(there.groups.map((g) => [g.name, g.color])).toEqual([["Trip", "#c2477d"]]);
    expect(there.tabs.filter((t) => t.group).map((t) => t.title)).toEqual(["Tab a", "Tab b"]);
    expect(titles(here)).toEqual(["Tab c"]);
  });
  it("asks which workspace when there are several, by name and team", async () => {
    await act(async () => { contexts.value = tree({ home: true }); });
    await flush();
    draw(); rightClick("a");
    await press("Move to another workspace…");
    expect(words()).toEqual(["Home", "Work · Acme"]);
    await press("Home");
    expect(invoke.mock.calls[0]?.[0].context).toEqual(HOME);
    expect(acrossPick.value).toBeNull();
    expect(said().text).toBe("Moved “Tab a” to Home.");
  });
  it("is in the palette for the tab in front", async () => {
    const row = must(paletteCommands().find((c) => c.name.startsWith("across.")), "row");
    expect(row).toMatchObject({ title: "Move this tab to Work", sub: "Tab a" });
    await act(async () => { runCommand(row.name); });
    await flush();
    expect(titles(there)).toEqual(["Theirs", "Tab a"]);
  });
  it("moves the keyboard to the next row when its own went", async () => {
    draw();
    act(() => { item("b").querySelector<HTMLElement>(".sb-r")?.focus(); });
    rightClick("b");
    await press("Move to Work");
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(document.activeElement?.closest("[data-entry]")).toBe(item("c"));
  });
  it("takes no more than Undo can bring back", async () => {
    set(Array.from({ length: 21 }, (_, i) => tab(`t${i}`, { group: "g1" })), { groups: [{ id: "g1", name: "Trip", color: "#fff", collapsed: false }] });
    act(() => render(h(ArcList, { onMenu: () => {} }), root));
    act(() => { must(root.querySelector(".sb-folder"), "folder").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await press("Move group to Work");
    expect(invoke).not.toHaveBeenCalled();
    expect(said().text).toBe("Move up to 20 tabs at a time, so that Undo can bring them all back.");
  });
});

describe("what stops on the way is said, and nothing is lost", () => {
  it("leaves everything open when the other workspace did not answer", async () => {
    invoke.mockRejectedValueOnce(new Error("timeout"));
    draw(); rightClick("a");
    await press("Move to Work");
    expect(titles(here)).toEqual(["Tab a", "Tab b", "Tab c"]);
    expect(said()).toMatchObject({ text: "Mini couldn't confirm that Work has the tab, so it stays open here.", icon: "warn" });
  });
  it("says added, not moved, when the tab went to another page meanwhile; Undo then only takes it out there", async () => {
    duringCall = () => { duringCall = undefined; here = { ...here, tabs: here.tabs.map((t) => (t.id === "a" ? { ...t, url: "https://a.example/next" } : t)) }; };
    draw(); rightClick("a");
    await press("Move to Work");
    expect(said().text).toBe("Added “Tab a” to Work. It is still open here too.");
    expect(titles(here)).toContain("Tab a");
    await undo();
    expect(titles(there)).toEqual(["Theirs"]);
    expect(here.tabs).toHaveLength(3);
  });
  it("closes nothing when the person has gone to another workspace meanwhile", async () => {
    duringCall = () => { duringCall = undefined; contexts.value = tree({ active: { ...WORK } }); };
    draw(); rightClick("a");
    await press("Move to Work");
    expect(vi.mocked(sidebarCommand).mock.calls.map(([, , x]) => x?.action)).toEqual(["across:give"]);
    expect(said().text).toBe("Added “Tab a” to Work. It is still open here too.");
  });
  it("keeps a project's tab here when the other workspace has no such profile, and says why", async () => {
    set([tab("a", { profile: "project-acme-1" }), tab("b")]);
    draw(); rightClick("a");
    await press("Move to Work");
    expect(titles(there)).toEqual(["Theirs"]);
    expect(titles(here)).toEqual(["Tab a", "Tab b"]);
    expect(said()).toMatchObject({ text: "“Tab a” stays here. Its sign-ins belong to the project Acme launch, and Work has no profile for it." });
    expect(said().action).toBeUndefined();
    profilesThere = [acme];
    rightClick("a");
    await press("Move to Work");
    expect(there.tabs.at(-1)?.profile).toBe("project-acme-1");
  });
  it("Undo leaves a tab that was used there, and says so", async () => {
    draw();
    for (const id of ["a", "b"]) act(() => { must(item(id).querySelector(".sb-r")).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
    rightClick("a");
    await press("Move 2 tabs to Work");
    there = { ...there, tabs: there.tabs.map((t) => (t.title === "Tab a" ? { ...t, sleeping: false, lastActive: 900 } : t)) };
    await undo();
    expect(titles(there)).toEqual(["Theirs", "Tab a"]);
    expect(titles(here).sort()).toEqual(["Tab b", "Tab c"]);
    expect(said().text).toBe("Brought back 1 tab. 1 tab stays in Work, because you used it there.");
  });
  it("Undo that can't reach the other workspace says they are still there, and opens no second copy here", async () => {
    draw(); rightClick("a");
    await press("Move to Work");
    invoke.mockRejectedValueOnce(new Error("away"));
    await undo();
    expect(said().text).toBe("Mini couldn't take them back out of Work. They are still there.");
    expect(titles(here)).toEqual(["Tab b", "Tab c"]);
  });
  it("a rule the organisation made since the menu opened still holds", async () => {
    await act(async () => { contexts.value = tree({ active: { ...WORK } }); });
    await flush();
    draw(); rightClick("a");
    vi.mocked(api.policyIn).mockResolvedValue({ org: "org", policy: { data: { allowExport: false } } } as never);
    await press("Move to Personal");
    expect(invoke).not.toHaveBeenCalled();
    expect(said().text).toBe("Your organisation keeps its pages in its own workspaces, so nothing was moved.");
  });
});
