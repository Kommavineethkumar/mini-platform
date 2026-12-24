// @vitest-environment happy-dom
// The project's tray in Files (Labs: Projects), as a person meets it: the view runs against the real worker on a fake disk.
import type { SidebarEntry } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { setProjectHere, type ProjectHere } from "@mini/kit";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, listed: [] as string[] }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: (path = "", includeHidden = false) => { disk.listed.push(path); return worker["files.list.v1"]({ path, includeHidden }, ctx()); },
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      write: (path: string, content: string, expectedRevision: string) => worker["files.write.v1"]({ path, content, expectedRevision }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      checkpoints: async () => ({ checkpoints: [] }),
      recent: async () => ({ items: [] }),
      bookmarks: async () => ({ bookmarks: [] }),
    },
  };
});
const sdk = vi.hoisted(() => ({
  workspace: "one", params: {} as Record<string, unknown>, toast: vi.fn(),
  kv: new Map<string, unknown>(), rows: new Map<string, SidebarEntry>(), upserts: [] as string[],
  asked: new Map<string, (args: { id: string }) => unknown>(), heard: new Map<string, Set<(e: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return { workspace: sdk.workspace }; },
  view: { get params() { return sdk.params; }, slot: "full-page", instance: "v1" },
  on: (event: string, fn: (e: unknown) => void) => {
    const set = sdk.heard.get(event) ?? new Set();
    sdk.heard.set(event, set.add(fn));
    return () => { set.delete(fn); };
  },
  handle: () => () => {},
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: {
    get: async (key: string, ws?: string) => sdk.kv.get(`${ws}:${key}`),
    set: async (key: string, value: unknown, ws?: string) => { sdk.kv.set(`${ws}:${key}`, value); },
    delete: async (key: string, ws?: string) => { sdk.kv.delete(`${ws}:${key}`); },
  },
  sidebar: {
    upsert: async (list: SidebarEntry[]) => { for (const e of list) { sdk.rows.set(e.id, e); sdk.upserts.push(e.id); } return list.length; },
    remove: async (ids: string[]) => { for (const id of ids) sdk.rows.delete(id); return ids.length; },
    list: async () => [...sdk.rows.values()],
    on: (command: string, fn: (args: { id: string }) => unknown) => { sdk.asked.set(command, fn); return () => { if (sdk.asked.get(command) === fn) sdk.asked.delete(command); }; },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
const wait = (ms = 0) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const settle = async () => { for (let i = 0; i < 6; i++) await wait(); };
/** Past the pause a row waits before it is said. */
const said = async () => { await settle(); await wait(140); await settle(); };
afterEach(async () => {
  await act(() => render(null, root));
  setProjectHere(null); disk.listed.length = 0;
  sdk.workspace = "one"; sdk.params = {}; sdk.toast.mockClear();
  for (const m of [sdk.kv, sdk.rows, sdk.asked, sdk.heard]) m.clear();
  sdk.upserts.length = 0;
});

const DISK = { "README.md": "# Hello", "budget.csv": "a,b", "trips/plan.md": "Tram 28", "trips/old/map.md": "map" };
async function mount(files: Record<string, string> = DISK) {
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await said();
}
const enter = async (ids: string[], x: Partial<ProjectHere> = {}) => { await act(() => setProjectHere({ name: "Trip", color: "#1d63d8", ids: new Set(ids), pages: [], ...x })); await settle(); };
const tray = () => root.querySelector<HTMLElement>("nav.ptray");
const papers = () => [...root.querySelectorAll<HTMLButtonElement>(".ptray-paper")];
const names = () => papers().map((b) => b.querySelector(".ptray-name")?.textContent);
const paper = (name: string) => papers().find((b) => b.querySelector(".ptray-name")?.textContent === name) ?? null;
const title = () => root.querySelector(".preview-title h2")?.textContent;
const rows = () => [...root.querySelectorAll('[role="option"] .file-name')].map((e) => e.textContent);

it("lays the project's files over the top folder, moves nothing else, and goes when the person leaves", async () => {
  await mount();
  expect(tray()).toBeNull();
  const before = [title(), rows(), [...sdk.upserts]];
  await enter(["open:trips/plan.md", "open:trips/", "open:budget.csv"]);
  expect(tray()?.getAttribute("aria-label")).toBe("In Trip");
  expect(names()).toEqual(["budget.csv", "trips", "plan.md"]);
  expect(paper("plan.md")?.querySelector(".ptray-where")?.textContent).toBe("trips");
  expect(paper("budget.csv")?.querySelector(".ptray-where")).toBeNull();
  expect([title(), rows(), [...sdk.upserts]]).toEqual(before);
  // It is beside the list, not in it.
  expect(root.querySelector('[role="listbox"] .ptray-paper')).toBeNull();
  await act(() => setProjectHere(null));
  expect(tray()).toBeNull();
});

it("opens a file with the tray left where it is, and goes into a folder", async () => {
  await mount();
  await enter(["open:trips/plan.md", "open:trips/"]);
  await press(paper("plan.md"));
  await said();
  expect(title()).toBe("plan.md");
  expect(sdk.rows.get("open:trips/plan.md")).toMatchObject({ state: { active: true } });
  expect(paper("plan.md")?.getAttribute("aria-current")).toBe("true");
  expect(rows()).toContain("README.md");
  await press(paper("trips"));
  await said();
  expect(rows().sort()).toEqual(["old", "plan.md"]);
  expect(tray()).toBeNull();
});

it("shows six, then all in place, and leaves while a search runs", async () => {
  await mount();
  await enter(Array.from({ length: 9 }, (_, i) => `open:f${i}.md`));
  expect(papers()).toHaveLength(6);
  const all = root.querySelector<HTMLButtonElement>(".ptray-all");
  expect(all?.textContent).toBe("Show all 9");
  await press(all);
  expect(papers()).toHaveLength(9);
  expect(all?.textContent).toBe("Show fewer");
  const field = root.querySelector<HTMLInputElement>('[role="combobox"]');
  await act(() => { if (field) { field.value = "read"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(tray()).toBeNull();
});

it("says what is gone, with one listing a folder, and still lets it be pressed", async () => {
  await mount();
  disk.listed.length = 0;
  await enter(["open:trips/plan.md", "open:trips/lost.md", "open:gone.md"]);
  expect(disk.listed.filter((p) => p === "trips")).toHaveLength(1);
  expect(paper("lost.md")?.textContent).toContain("Moved or deleted");
  expect(paper("gone.md")?.textContent).toContain("Moved or deleted");
  expect(paper("plan.md")?.textContent).not.toContain("Moved or deleted");
  await press(paper("lost.md"));
  await said();
  expect(root.textContent).toContain("Could not read lost.md");
});

it("leads with the project's own folder, and ignores one that is not in this workspace", async () => {
  await mount();
  await enter([], { folder: "trips" });
  expect(names()).toEqual(["Project folder"]);
  expect(papers()[0]?.title).toBe("trips");
  await enter([], { folder: "../trips" });
  expect(tray()).toBeNull();
});
