// @vitest-environment happy-dom
// "Add to project…" in More while Mini's own top band is the Browser's bar (labs.projects): the page in front, beside "Read page later", and
// never a private or an agent's tab, with the switch off, or with someone else looking.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { parseToolbarState } from "@mini/types/toolbar";
import { presenting } from "../state/audience";
import { labProjects } from "../state/labSignals";
import { emptyProjects } from "../state/projects";
import { newProject, projectPick, projectsState } from "../state/projectsStore";
import { sidebarEntries } from "../state/sidebar";
import type { SbEntry } from "../state/sidebarModel";
import { apps, contexts } from "../state/store";
import { must } from "../testSupport";
import { BandRight } from "./BrowserBand";

vi.mock("./bridge", async (o) => ({ ...(await o<object>()), frameById: () => null, callFrame: vi.fn(async () => ({ output: { ok: true } })) }));
const B = "dev.mini.browser";
const state = must(parseToolbarState({ v: 1, tabId: "t1", url: "https://a.test/", text: "a.test", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true, loading: false, tabs: 1, menu: [],
  items: [{ id: "bookmark", title: "Bookmark this page", icon: "star", default: "band" }, { id: "readLater", title: "Read page later", icon: "book", default: "menu" }, { id: "downloads", title: "Downloads", icon: "download", default: "menu" }] }));
const tab = (x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id: "t1", kind: "tab", title: "Tram", url: "https://a.test/", ...x });
let root: HTMLElement;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const labels = async () => {
  act(() => render(null, root));
  await act(() => render(h(BandRight, { view: { itemId: "b1", appId: B, state, tier: "wide", solo: false, tabChip: false } as never, fit: null, hidden: false, pane: null }), root));
  await act(() => { must(root.querySelector<HTMLElement>('[data-testid="band-more"]')).click(); });
  return rows().map((e) => e.textContent?.trim());
};
beforeEach(() => {
  localStorage.clear(); root = document.body.appendChild(document.createElement("div"));
  contexts.value = { active: { workspace: "local:w1" }, local: [{ id: "local:w1", name: "Personal" }], accounts: [] } as never;
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { id: B, name: "Browser", capabilities: [], views: [] } }] as never;
  projectsState.value = emptyProjects(); sidebarEntries.value = [tab()]; labProjects.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); projectPick.value = null; presenting.value = false; labProjects.value = false; projectsState.value = emptyProjects(); sidebarEntries.value = []; contexts.value = null; });

it("is after Read page later, and opens the picker for the page in front", async () => {
  expect((await labels()).slice(0, 3)).toEqual(["Read page later", "Add to project…", "Downloads"]);
  await act(() => { must(rows()[1]).click(); });
  expect(projectPick.value?.rows).toMatchObject([{ id: "t1", kind: "tab" }]);
  expect(rows()).toEqual([]);
});
it("says Take out while the project the person is in has the page", async () => {
  newProject([tab()], { name: "Trip", enter: true });
  expect(await labels()).toContain("Take out of Trip");
});
it("is not there for a private, an agent's or an empty tab, while presenting, or with the switch off", async () => {
  for (const x of [{ private: true }, { subtitle: "Private", url: undefined }, { state: { agent: true } }, { url: "mini://newtab" }] as Partial<SbEntry>[]) {
    sidebarEntries.value = [tab(x)];
    expect(await labels()).toEqual(expect.not.arrayContaining(["Add to project…"]));
  }
  sidebarEntries.value = [tab()];
  presenting.value = true; expect(await labels()).not.toContain("Add to project…"); presenting.value = false;
  labProjects.value = false; expect(await labels()).not.toContain("Add to project…");
});
