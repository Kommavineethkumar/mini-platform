// @vitest-environment happy-dom
// A shell that is over, in a tab or in one pane of a split: closing it, starting it again and naming it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

interface Listed { id: string; status: string; cwd?: string; customName?: string; exitCode?: number }
const fixture = vi.hoisted(() => ({
  sessions: [] as Listed[], stored: {} as Record<string, unknown>, themes: [] as (string | undefined)[],
  spawn: vi.fn<(args: Record<string, unknown>) => Promise<{ id: string; cwd?: string }>>(), kill: vi.fn<(id: string) => Promise<void>>(), rename: vi.fn<(id: string, name: string | null) => Promise<void>>(), said: vi.fn(),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true, wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: fixture.rename, spawn: fixture.spawn, list: async () => fixture.sessions.map((s) => ({ ...s })), kill: fixture.kill },
    kv: { get: async (key: string) => fixture.stored[key], set: async (key: string, v: unknown) => { fixture.stored[key] = v; }, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: fixture.said },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = ""; accepting = true; ended = false; resumeAt: number | null = null; focus = vi.fn();
    term = { getSelection: () => "", cols: 80, rows: 24 };
    constructor(_: unknown, o: { scheme?: string }) { fixture.themes.push(o.scheme); }
    bind(id: string) { this.id = id; }
    fullText() { return ""; } insert() {} type() {} preloadFind() {} find() { return Promise.resolve(false); } clearFind() {}
    place() {} show() {} hide() {} safeFit() {} scheduleFit() {} apply() {} dispose() {}
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
const gone = (id: string) => Object.assign(new Error(`terminal session ${id} not found`), { code: "not_found" });
/** As the host does it: one that runs is stopped, one that ended is forgotten, one it does not know is refused. */
const kill = async (id: string) => { if (!fixture.sessions.some((s) => s.id === id)) throw gone(id); fixture.sessions = fixture.sessions.filter((s) => s.id !== id); };
const start = async (layout: unknown, sessions: Listed[], extra: Record<string, unknown> = {}) => {
  let n = 0;
  fixture.kill.mockImplementation(kill);
  fixture.rename.mockImplementation(async (id) => { if (!fixture.sessions.some((s) => s.id === id)) throw gone(id); });
  fixture.spawn.mockImplementation(async (a) => { const id = `new${++n}`, cwd = (a.cwd as string) || "/w"; fixture.sessions = [...fixture.sessions, { id, status: "running", cwd, ...(a.name ? { customName: a.name as string } : {}) }]; return { id, cwd }; });
  fixture.sessions = sessions;
  fixture.stored = { "layout/v1": layout, ...extra };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(tabs().length).toBeGreaterThan(0));
};
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); fixture.themes = []; for (const f of [fixture.spawn, fixture.kill, fixture.rename, fixture.said]) f.mockReset(); });

const tabs = () => [...root.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')];
const button = (label: string) => {
  const b = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((x) => x.getAttribute("aria-label") === label || x.textContent?.startsWith(label));
  if (!b) throw new Error(`no "${label}"`);
  return b;
};
const press = async (label: string) => { await act(async () => { button(label).click(); }); };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const one = (id: string, name = "") => ({ key: `t-${id}`, name, layout: { kind: "pane", id }, focus: id });
const over = (id: string): Listed => ({ id, status: "exited", exitCode: 0, cwd: "/w/a" });

it("closes a tab whose shell another window let go of already", async () => {
  await start({ tabs: [one("a"), one("b")], active: "t-a", schemes: {} }, [over("a"), { id: "b", status: "running", cwd: "/w/b" }]);
  await vi.waitFor(() => button("Close tab"));
  // The other window closed it: the host forgot it, and this one was not told.
  fixture.sessions = fixture.sessions.filter((s) => s.id !== "a");
  await press("Close tab");
  await settle();
  expect(tabs()).toHaveLength(1);
  expect(root.textContent).not.toContain("not found");
});

it("starts one shell when Start again here is pressed twice", async () => {
  await start({ tabs: [one("a")], active: "t-a", schemes: {} }, [over("a")]);
  await vi.waitFor(() => button("Start again here"));
  const answers: (() => void)[] = [];
  fixture.kill.mockImplementation((id) => new Promise<void>((done, no) => { answers.push(() => { kill(id).then(done, no); }); }));
  await press("Start again here");
  await press("Start again here");
  for (const answer of answers) { await act(async () => { answer(); }); await settle(); }
  expect(fixture.spawn).toHaveBeenCalledTimes(1);
  expect(tabs()).toHaveLength(1);
  expect(root.textContent).not.toContain("not found");
});

it("keeps a name given to a tab whose shell stopped, for the shell that starts there", async () => {
  await start({ tabs: [one("a")], active: "t-a", schemes: {}, places: { a: { cwd: "/w/api" } } }, []);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Session ended"]')).not.toBeNull());
  await act(async () => { tabs()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true })); });
  const field = root.querySelector<HTMLInputElement>('[role="tab"] input')!;
  await act(async () => { field.value = "Server"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle();
  expect(fixture.said.mock.calls.flat().filter((w) => String(w).includes("not found"))).toEqual([]);
  expect(tabs()[0]!.textContent).toContain("Server");
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="Session ended"] button')?.click(); });
  await settle();
  expect(fixture.spawn.mock.calls[0]?.[0]).toMatchObject({ cwd: "/w/api", name: "Server" });
  expect(tabs()[0]!.textContent).toContain("Server");
});

it("leaves a tab closed that was closed while its new shell was starting", async () => {
  await start({ tabs: [one("a"), one("b")], active: "t-a", schemes: {}, places: { a: { cwd: "/w/api" } } }, [{ id: "b", status: "running", cwd: "/w/b" }]);
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Session ended"]')).not.toBeNull());
  let answer = () => {};
  const spawn = fixture.spawn.getMockImplementation()!;
  fixture.spawn.mockImplementation((a) => new Promise((done) => { answer = () => { void spawn(a).then(done); }; }));
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="Session ended"] button')?.click(); });
  await press("Close api");
  await settle();
  expect(tabs()).toHaveLength(1);
  await act(async () => { answer(); });
  await settle();
  expect(tabs()).toHaveLength(1);
  expect(fixture.sessions.map((s) => s.id)).toEqual(["b"]);
  // Nothing is left that waits for it.
  expect([...document.querySelectorAll<HTMLButtonElement>("[aria-label^=\"New \"]")].map((b) => b.disabled)).not.toContain(true);
});

it("goes on with the other stopped shells when one of them is closed while it starts", async () => {
  await start({ tabs: [one("a"), one("b")], active: "t-a", schemes: {}, places: { a: { cwd: "/w/api" }, b: { cwd: "/w/web" } } }, []);
  await vi.waitFor(() => button("Start all 2"));
  let answer = () => {};
  const spawn = fixture.spawn.getMockImplementation()!;
  fixture.spawn.mockImplementationOnce((a) => new Promise((done) => { answer = () => { void spawn(a).then(done); }; }));
  await press("Start all 2");
  await press("Close api");
  await act(async () => { answer(); });
  await settle();
  expect(tabs().map((t) => t.textContent)).toEqual([expect.stringContaining("web")]);
  expect(fixture.sessions.map((s) => s.cwd)).toEqual(["/w/web"]);
});
