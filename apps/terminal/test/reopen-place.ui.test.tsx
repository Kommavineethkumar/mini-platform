// @vitest-environment happy-dom
// An ended pane remembers where its shell was (App.tsx `places`): "New session" there opens in the same folder with the
// same name, falls back to the default folder when the host refuses the remembered one, and the arrangement saved to the
// app's storage carries the folder of every pane still shown.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { pane, type Tab } from "../src/layout";

interface Listed { id: string; status: string; cwd?: string; customName?: string }
const fixture = vi.hoisted(() => ({
  sessions: [] as Listed[],
  stored: {} as Record<string, unknown>,
  spawn: vi.fn<(args: Record<string, unknown>) => Promise<{ id: string }>>(),
  saved: vi.fn<(key: string, value: unknown) => Promise<void>>(async () => {}),
  bound: [] as string[],
  urls: [] as { path: string; query: unknown }[],
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: (path: string, query?: unknown) => { fixture.urls.push({ path, query }); return "ws://127.0.0.1:1"; },
    on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: fixture.spawn, list: async () => [...fixture.sessions], kill: vi.fn(async () => {}) },
    kv: { get: async (key: string) => fixture.stored[key], set: fixture.saved, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    accepting = true;
    ended = false;
    resumeAt: number | null = null;
    focus = vi.fn();
    constructor(_: HTMLElement, _o: unknown) {}
    bind(id: string) { this.id = id; fixture.bound.push(id); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    fullText() { return ""; }
    insert() {}
    type() {}
    preloadFind() {}
    find() { return Promise.resolve(false); }
    clearFind() {}
    place() {}
    show() {}
    hide() {}
    safeFit() {}
    scheduleFit() {}
    apply() {}
    dispose() {}
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.sessions = [];
  fixture.stored = {};
  fixture.bound = [];
  fixture.urls = [];
  fixture.spawn.mockReset();
  fixture.saved.mockClear();
});

const tab = (key: string, id: string): Tab => ({ key, name: "", layout: pane(id), focus: id });
const ended = () => root.querySelector<HTMLElement>('section[aria-label="Session ended"]');
const button = (name: string) => {
  const b = [...(ended()?.querySelectorAll("button") ?? [])].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`no "${name}" button in the ended pane`);
  return b;
};
/** The newest `places` written with the arrangement. */
const savedPlaces = () => (fixture.saved.mock.calls.filter(([key]) => key === "layout/v1").at(-1)?.[1] as { places?: unknown } | undefined)?.places;

/** Terminal opens with one saved pane whose session the host no longer has. */
async function startWithEndedPane(place?: { cwd: string; name?: string }) {
  fixture.stored["layout/v1"] = { tabs: [tab("1", "gone")], active: "1", schemes: {}, ...(place ? { places: { gone: place } } : {}) };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(ended()).not.toBeNull());
}
/** The host lists the new session once it has been spawned, as the real one does. */
const spawns = (id: string, listed: Omit<Listed, "id" | "status">) => async () => { fixture.sessions = [{ id, status: "running", ...listed }]; return { id }; };

it("says where the new session will open and starts it there, with the old name", async () => {
  await startWithEndedPane({ cwd: "/work/api", name: "server" });
  expect(ended()?.textContent).toContain("A new session opens in /work/api.");
  expect(ended()?.textContent).not.toContain("Nothing was restarted");
  expect(fixture.spawn).not.toHaveBeenCalled(); // nothing restarts by itself

  fixture.spawn.mockImplementation(spawns("fresh", { cwd: "/work/api", customName: "server" }));
  await act(async () => { button("New session").click(); });
  await vi.waitFor(() => expect(ended()).toBeNull());
  expect(fixture.spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cwd: "/work/api", name: "server" }));
  expect(fixture.bound).toEqual(["fresh"]);
  // The first link of a new view names no position: its screen is empty.
  expect(fixture.urls).toEqual([{ path: "/api/v1/ws/pty/fresh", query: undefined }]);
});

it("keeps today's wording and opens in the default folder when no folder was remembered", async () => {
  await startWithEndedPane();
  expect(ended()?.textContent).toContain("Nothing was restarted.");
  fixture.spawn.mockImplementation(spawns("fresh", { cwd: "/home/me" }));
  await act(async () => { button("New session").click(); });
  await vi.waitFor(() => expect(ended()).toBeNull());
  expect(fixture.spawn).toHaveBeenCalledTimes(1);
  const args = fixture.spawn.mock.calls[0]?.[0] ?? {};
  expect("cwd" in args || "name" in args).toBe(false);
});

it("opens in the default folder when the host refuses the remembered one, in the same view", async () => {
  await startWithEndedPane({ cwd: "/work/deleted", name: "server" });
  fixture.spawn.mockRejectedValueOnce(Object.assign(new Error("that folder does not exist"), { code: "not_found" }));
  fixture.spawn.mockImplementation(spawns("fresh", { cwd: "/home/me", customName: "server" }));
  await act(async () => { button("New session").click(); });
  await vi.waitFor(() => expect(ended()).toBeNull());
  expect(fixture.spawn).toHaveBeenCalledTimes(2);
  expect(fixture.spawn.mock.calls[0]?.[0]).toMatchObject({ cwd: "/work/deleted", name: "server" });
  const retry = fixture.spawn.mock.calls[1]?.[0] ?? {};
  expect("cwd" in retry).toBe(false);
  expect(retry).toMatchObject({ name: "server" });
  expect(fixture.bound).toEqual(["fresh"]); // one view, bound once
  expect(root.querySelector('[role="alert"]')).toBeNull(); // the refusal is not shown as an error
});

it("shows the error and keeps the ended pane when the retry fails too", async () => {
  await startWithEndedPane({ cwd: "/work/deleted" });
  fixture.spawn.mockRejectedValue(new Error("Too many terminal sessions."));
  await act(async () => { button("New session").click(); });
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(root.textContent).toContain("Too many terminal sessions."));
  expect(ended()).not.toBeNull();
  expect(fixture.bound).toEqual([]);
});

it("saves the folder and name of each pane with the arrangement, and keeps an ended pane's", async () => {
  fixture.sessions = [{ id: "live", status: "running", cwd: "/work/web", customName: "web" }];
  fixture.stored["layout/v1"] = { tabs: [tab("1", "gone"), tab("2", "live")], active: "2", schemes: {}, places: { gone: { cwd: "/work/api" }, closed: { cwd: "/long/ago" } } };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(savedPlaces()).toEqual({ gone: { cwd: "/work/api" }, live: { cwd: "/work/web", name: "web" } }), { timeout: 3000 });
});
