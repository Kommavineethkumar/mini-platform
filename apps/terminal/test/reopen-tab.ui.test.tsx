// @vitest-environment happy-dom
// "Reopen closed tab": the tab closed last comes back where it stood, with its splits and new shells in the folders its panes were in.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { reopenTab, type Tab } from "../src/layout";

interface Listed { id: string; status: string; cwd?: string; customName?: string }
const fixture = vi.hoisted(() => ({ sessions: [] as Listed[], stored: {} as Record<string, unknown>, spawn: vi.fn<(args: Record<string, unknown>) => Promise<{ id: string }>>(), toast: vi.fn() }));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true, wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: fixture.spawn, list: async () => [...fixture.sessions], kill: vi.fn(async (id: string) => { fixture.sessions = fixture.sessions.filter((s) => s.id !== id); }) },
    kv: { get: async (key: string) => fixture.stored[key], set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: vi.fn() },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = ""; accepting = true; ended = false; resumeAt: number | null = null; focus = vi.fn();
    term = { getSelection: () => "", cols: 80, rows: 24 };
    bind(id: string) { this.id = id; }
    fullText() { return ""; } insert() {} type() {} preloadFind() {} find() { return Promise.resolve(false); } clearFind() {}
    place() {} show() {} hide() {} safeFit() {} scheduleFit() {} apply() {} dispose() {}
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); fixture.sessions = []; fixture.spawn.mockReset(); });

const pair: Tab = { key: "b", name: "Server", focus: "b1", layout: { kind: "split", dir: "row", ratio: 0.7, a: { kind: "pane", id: "b1" }, b: { kind: "pane", id: "b2" } } };
const tabs = () => [...root.querySelectorAll('[role="tablist"] [role="tab"]')].map((t) => t.textContent);
const press = async (label: string) => {
  const b = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.startsWith(label));
  if (!b) throw new Error(`no "${label}"`);
  await act(async () => { b.click(); });
};

it("brings back a closed tab in its place, with its name, its splits and its folders", async () => {
  fixture.sessions = [{ id: "a1", status: "running", cwd: "/w/a" }, { id: "b1", status: "running", cwd: "/w/api" }, { id: "b2", status: "running", cwd: "/w/web", customName: "vite" }, { id: "c1", status: "running", cwd: "/w/c" }];
  const one = (key: string, id: string): Tab => ({ key, name: "", layout: { kind: "pane", id }, focus: id });
  fixture.stored["layout/v1"] = { tabs: [one("a", "a1"), pair, one("c", "c1")], active: "b", schemes: {} };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(tabs()).toHaveLength(3));
  await press("More");
  expect(document.body.textContent).not.toContain("Reopen closed tab");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

  await press("Close Server");
  await vi.waitFor(() => expect(tabs()).toHaveLength(2));
  let n = 0;
  fixture.spawn.mockImplementation(async (a) => { const id = `new${++n}`; fixture.sessions = [...fixture.sessions, { id, status: "running", cwd: a.cwd as string, ...(a.name ? { customName: a.name as string } : {}) }]; return { id }; });
  if (!document.querySelector('[role="menu"]')) await press("More");
  await press("Reopen closed tab");
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(2));
  expect(fixture.spawn.mock.calls.map(([a]) => [a.cwd, a.name])).toEqual([["/w/api", undefined], ["/w/web", "vite"]]);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Session ended"]')).toBeNull());
  expect(tabs()).toHaveLength(3);
  expect(tabs()[1]).toContain("Server");
  expect(root.querySelector(".divider")?.getAttribute("aria-valuenow")).toBe("70");
});

it("starts every ended shell at once, each in its folder, and leaves the tab in front in front", async () => {
  fixture.stored["layout/v1"] = { tabs: [{ key: "a", name: "Docs", layout: { kind: "pane", id: "a1" }, focus: "a1" }, pair], active: "b", schemes: {}, places: { a1: { cwd: "/w/docs" }, b1: { cwd: "/w/api" }, b2: { cwd: "/w/web", name: "vite" } } };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelectorAll('[aria-label="Session ended"]')).toHaveLength(2));
  let n = 0;
  fixture.spawn.mockImplementation(async (a) => { const id = `all${++n}`; fixture.sessions = [...fixture.sessions, { id, status: "running", cwd: a.cwd as string }]; return { id }; });
  await press("Start all 3");
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(3));
  expect(fixture.spawn.mock.calls.map(([a]) => a.cwd)).toEqual(["/w/docs", "/w/api", "/w/web"]);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Session ended"]')).toBeNull());
  expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Server");
});

const server = { id: "p1", name: "Server", shell: "ssh", args: ["--", "pat@example.com"], cwd: "", env: {}, scheme: "" };
const starts = () => { let n = 0; fixture.spawn.mockImplementation(async (a) => { const id = `again${++n}`; fixture.sessions = [...fixture.sessions, { id, status: "running", cwd: a.cwd as string, ...(a.name ? { customName: a.name as string } : {}) }]; return { id, cwd: a.cwd }; }); };

it("starts a stopped shell with the profile it had: a connection to a server connects again, also after its tab was closed", async () => {
  fixture.stored["profiles/v1"] = [server];
  fixture.sessions = [{ id: "s1", status: "exited", cwd: "/w/a", customName: "Server" }];
  fixture.stored["layout/v1"] = { tabs: [{ key: "a", name: "", layout: { kind: "pane", id: "s1" }, focus: "s1" }], active: "a", schemes: {}, places: { s1: { cwd: "/w/a", name: "Server", profile: "p1" } } };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  starts();
  await vi.waitFor(() => expect(root.textContent).toContain("Start again here"));
  await press("Start again here");
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(root.textContent).not.toContain("Start again here"));
  await vi.waitFor(() => expect(tabs()).toHaveLength(1));
  await press("Close Server");
  await vi.waitFor(() => expect(root.textContent).toContain("Reopen closed tab"));
  await press("Reopen closed tab");
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(2));
  for (const [a] of fixture.spawn.mock.calls) expect(a).toMatchObject({ shell: "ssh", args: ["--", "pat@example.com"], cwd: "/w/a", name: "Server" });
});

it("says which profile a pane left from last time starts with, and the default shell where that profile is gone", async () => {
  fixture.stored["profiles/v1"] = [server];
  fixture.stored["layout/v1"] = { tabs: [pair], active: "b", schemes: {}, places: { b1: { cwd: "/w/api", profile: "p1" }, b2: { cwd: "/w/web", profile: "deleted" } } };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('[data-ended-pane="b1"]')?.textContent).toContain("A new session with the profile “Server” opens in /w/api"));
  expect(root.querySelector('[data-ended-pane="b2"]')?.textContent).toContain("A new session opens in /w/web");
  starts();
  await press("Start all 2");
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(2));
  expect(fixture.spawn.mock.calls.map(([a]) => [a.shell, a.cwd])).toEqual([["ssh", "/w/api"], [undefined, "/w/web"]]);
});

it("closes every stopped shell from More, and leaves the ones that run", async () => {
  fixture.sessions = [{ id: "run", status: "running", cwd: "/w/run" }];
  fixture.stored["layout/v1"] = { tabs: [{ key: "a", name: "Running", layout: { kind: "pane", id: "run" }, focus: "run" }, pair, { key: "c", name: "Docs", layout: { kind: "pane", id: "c1" }, focus: "c1" }], active: "a", schemes: {} };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(tabs()).toHaveLength(3));
  await press("More");
  await press("Close all 3 stopped shells");
  await vi.waitFor(() => expect(tabs()).toHaveLength(1));
  expect(tabs()[0]).toContain("Running");
  expect(fixture.spawn).not.toHaveBeenCalled();
});

it("gives the tab and its panes new ids, and keeps the folder of each", () => {
  const { tab, places } = reopenTab({ tab: pair, at: 1, places: { b2: { cwd: "/w/web", name: "vite" } } });
  expect(tab.key).not.toBe("b");
  expect(tab.layout).toMatchObject({ kind: "split", dir: "row", ratio: 0.7 });
  expect(Object.values(places)).toEqual([{ cwd: "/w/web", name: "vite" }]);
  expect(Object.keys(places)[0]).not.toBe(tab.focus);
});
