// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { mini } from "@mini/sdk";
import { App } from "../src/Runtime";
const events = vi.hoisted(() => new Map<string, (e: Record<string, unknown> | boolean) => void>());
const emit = (name: string, payload: Record<string, unknown> | boolean) => {
  const listener = events.get(name);
  if (!listener) throw new Error(`no listener for ${name}`);
  listener(payload);
};
const off = vi.hoisted(() => vi.fn());
const shell = vi.hoisted(() => ({ show: (_visible: boolean) => {}, listeners: (): number => 0 }));
vi.mock("@mini/sdk", async (orig) => {
  // The real `onActive` / `activeInterval` on a mini whose shell is this test: `shell.show(v)` reaches it as a shell message.
  const { createMini } = await orig<typeof import("@mini/sdk")>();
  const bridgeListeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const deliver = (m: Record<string, unknown>) => { for (const cb of [...bridgeListeners]) cb({ mini: 1, ...m }, true); };
  const init = { hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.mini.engine.chromium", version: "0.0.0" },
    view: { id: "main", instance: "i1", slot: "full-page", params: {} }, context: { workspace: "local:one" }, theme: "dark", settings: {} };
  const real = createMini({
    bridge: {
      parent: { postMessage: (m) => { if ((m as { type?: string })?.type === "hello") queueMicrotask(() => deliver({ type: "init", ...init })); } },
      isTop: false,
      listen: (cb) => { bridgeListeners.add(cb); return () => { bridgeListeners.delete(cb); }; },
    },
    fetch: async () => new Response("{}"),
    root: null,
    document,
  });
  await real.ready();
  const subs = new Set<() => void>();
  shell.show = (visible) => deliver({ type: "visibility", visible });
  shell.listeners = () => subs.size;
  return { mini: {
    app: { id: "dev.mini.engine.chromium" }, ready: vi.fn(async () => ({})),
    hostFetch: vi.fn(), on: vi.fn((name, fn) => { events.set(name, fn); return () => { off(name); events.delete(name); }; }),
    get visible() { return real.visible; },
    onActive: (cb: (active: boolean) => void) => { const stop = real.onActive(cb); subs.add(stop); return () => { subs.delete(stop); stop(); }; },
    activeInterval: real.activeInterval,
    ui: { setTitle: vi.fn(), engineAction: vi.fn(), openView: vi.fn() },
  } };
});
let root: HTMLElement;
let engine: Record<string, unknown>;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
// Exact names over the whole document, so menu rows (the kit's Popover renders outside `root`) are found too and
// "Remove" is never mistaken for "Remove Chromium…". The download button carries its size, so it is found by its start.
const buttons = () => [...document.querySelectorAll("button")];
const must = <T,>(found: T | null | undefined, what: string): T => { if (found == null) throw new Error(`not found: ${what}`); return found; };
const button = (name: string) => buttons().find((b) => b.textContent?.trim() === name);
const buttonStarting = (name: string) => buttons().find((b) => b.textContent?.trim().startsWith(name));
const click = (name: string) => act(async () => { must(button(name), name).click(); });
const clickStarting = (name: string) => act(async () => { must(buttonStarting(name), name).click(); });
const more = () => root.querySelector<HTMLButtonElement>('[aria-label="More"]');
const openMore = () => act(async () => { must(more(), "More").click(); });
const menuRows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
const menuItems = () => menuRows().map((x) => x.textContent?.trim());
const clickMenu = (name: string) => act(async () => { must(menuRows().find((x) => x.textContent?.trim() === name), name).click(); });
const openDetails = () => act(async () => { must(root.querySelector<HTMLButtonElement>(".runtime-details .mini-disc-head"), "Details").click(); });
const detailsBody = () => must(root.querySelector<HTMLElement>(".runtime-details .mini-disc-body"), "Details body");
beforeEach(async () => {
  vi.clearAllMocks(); events.clear();
  root = document.createElement("div"); document.body.append(root);
  engine = { id: mini.app.id, label: "Chromium", version: "123", available: true, downloaded: false, selected: false, downloadBytes: 200 * 2 ** 20 };
  vi.mocked(mini.hostFetch).mockImplementation(async () => new Response(JSON.stringify({ engines: [engine] })));
  vi.mocked(mini.ui.engineAction).mockResolvedValue({ ok: true });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });
const mount = async () => { await act(async () => render(<App />, root)); await tick(); };
it("shows the page although a download reports its progress while the engine is first read", async () => {
  let answer: (r: Response) => void = () => {};
  vi.mocked(mini.hostFetch).mockImplementationOnce(() => new Promise<Response>((done) => { answer = done; }));
  await mount();
  await act(async () => { emit("engine.progress", { id: mini.app.id, phase: "downloading", received: 10 * 2 ** 20, total: 200 * 2 ** 20 }); });
  await act(async () => { answer(new Response(JSON.stringify({ engines: [{ ...engine, download: { phase: "downloading", received: 9 * 2 ** 20, total: 200 * 2 ** 20 } }] }))); });
  await tick();
  expect(button("Cancel")).toBeTruthy();
  await act(async () => { emit("engine.progress", { id: mini.app.id, phase: "downloading", received: 100 * 2 ** 20, total: 200 * 2 ** 20 }); });
  expect(root.textContent).toContain("50%");
});
it("opened midway through a download, tells its speed and time left from what came since", async () => {
  engine.download = { phase: "downloading", received: 150 * 2 ** 20, total: 200 * 2 ** 20 };
  await mount();
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 10_000);
  try {
    await act(async () => { emit("engine.progress", { id: mini.app.id, phase: "downloading", received: 155 * 2 ** 20, total: 200 * 2 ** 20 }); });
    // 5 MB in 10 seconds, 45 MB to go: not 155 MB in 10 seconds.
    expect(root.querySelector(".runtime-progress-copy")?.textContent).toMatch(/51[0-2] KB\/s · About 2 min left/);
  } finally { clock.mockRestore(); }
});
it("skips periodic engine requests while hidden, polls every 5s only while running, and avoids redundant setTitle IPC", async () => {
  vi.useFakeTimers();
  try {
    engine = { ...engine, downloaded: true, running: [{ store: "personal", pages: 1 }] };
    await act(async () => render(<App />, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const initial = vi.mocked(mini.hostFetch).mock.calls.length;
    const titleCalls = vi.mocked(mini.ui.setTitle).mock.calls.length;
    await act(async () => { shell.show(false); });
    await act(async () => { await vi.advanceTimersByTimeAsync(12000); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial);
    await act(async () => { shell.show(true); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial + 2);
    // Unchanged status line across polls does not re-send setTitle IPC.
    expect(mini.ui.setTitle).toHaveBeenCalledTimes(titleCalls);
  } finally { act(() => render(null, root)); vi.useRealTimers(); }
});
it("parked by the shell (document.hidden stays false) for ten minutes while running: no engine requests; shown again: one", async () => {
  vi.useFakeTimers();
  try {
    engine = { ...engine, downloaded: true, running: [{ store: "personal", pages: 1 }] };
    await act(async () => render(<App />, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const initial = vi.mocked(mini.hostFetch).mock.calls.length;
    await act(async () => { shell.show(false); });
    expect(document.hidden).toBe(false);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial);
    await act(async () => { shell.show(true); });
    await act(async () => { shell.show(true); }); // a repeated "shown" is not a return
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial + 3);
    act(() => render(null, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial + 3);
  } finally { act(() => render(null, root)); vi.useRealTimers(); }
});
it("does not poll periodically when idle (relies on engine.changed / engine.progress)", async () => {
  vi.useFakeTimers();
  try {
    await act(async () => render(<App />, root));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const initial = vi.mocked(mini.hostFetch).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial);
    await act(async () => { emit("engine.changed", {}); });
    expect(mini.hostFetch).toHaveBeenCalledTimes(initial + 1);
  } finally { act(() => render(null, root)); vi.useRealTimers(); }
});
it("downloads through the broker and allows cancellation before the download request settles", async () => {
  let finish!: (v: { ok: boolean }) => void;
  vi.mocked(mini.ui.engineAction).mockImplementation(async (req) => req.action === "download" ? new Promise((resolve) => { finish = resolve; }) : { ok: true });
  await mount(); expect(buttonStarting("Download Chromium")?.textContent).toContain("200 MB");
  await clickStarting("Download Chromium"); await tick();
  expect(button("Cancel")?.disabled).toBe(false);
  await click("Cancel"); await tick();
  expect(mini.ui.engineAction).toHaveBeenLastCalledWith({ action: "cancel", engineId: mini.app.id });
  await act(async () => finish({ ok: true }));
  expect(buttonStarting("Download Chromium")).toBeDefined();
});
it("subscribes to progress, shows phases and percentage, and updates the title", async () => {
  await mount();
  await act(async () => { emit("engine.progress", { id: mini.app.id, phase: "downloading", received: 50 * 2 ** 20, total: 200 * 2 ** 20 }); });
  expect(root.textContent).toContain("25% · 50 MB / 200 MB");
  expect(root.querySelector("progress")?.value).toBe(.25);
  await act(async () => { emit("engine.progress", { id: mini.app.id, phase: "warming" }); });
  expect(root.textContent).toContain("Warming");
  expect(mini.ui.setTitle).toHaveBeenLastCalledWith("Chromium", expect.stringContaining("Warming"));
  act(() => render(null, root));
  expect(off.mock.calls.map(([name]) => name)).toEqual(["engine.progress", "engine.changed"]);
  expect(shell.listeners()).toBe(0);
});
it("shows startup failures, repairs, and delegates Built-in selection to shell confirmation", async () => {
  engine = { ...engine, downloaded: true, startError: { message: "Runtime failed to start" } };
  await mount(); expect(root.textContent).toContain("Runtime failed to start");
  await openMore(); await clickMenu("Use Built-in");
  expect(mini.ui.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "engine", sub: "engine", switchEngine: "system" } });
  await openMore(); await clickMenu("Download again");
  expect(mini.ui.engineAction).toHaveBeenCalledWith({ action: "repair", engineId: mini.app.id });
});
it("shows both profile telemetry, the selected engine, and removal confirmation", async () => {
  engine = { ...engine, downloaded: true, selected: true, diskBytes: 400 * 2 ** 20, running: [
    { store: "personal", pages: 2, stats: { processes: 3, memoryBytes: 100 * 2 ** 20 } },
    { store: "agent:run1", pages: 1, stats: { processes: 2, memoryBytes: 50 * 2 ** 20 } },
  ] };
  await mount();
  expect(root.textContent).toContain("Used for new tabs");
  await openDetails(); expect(detailsBody().hidden).toBe(false);
  expect(detailsBody().textContent).toContain("3 processes · 100 MB memory"); expect(detailsBody().textContent).toContain("2 processes · 50 MB memory");
  await click("Open browser"); expect(mini.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main" });
  await openMore(); await clickMenu("Remove Chromium…"); expect(mini.ui.engineAction).not.toHaveBeenCalled();
  expect(root.querySelector(".runtime-confirm")?.textContent).toContain("It frees 400 MB.");
  await click("Remove"); expect(mini.ui.engineAction).toHaveBeenLastCalledWith({ action: "remove", engineId: mini.app.id });
});
it("counts project profiles apart from the personal one (Prompt 33)", async () => {
  engine = { ...engine, downloaded: true, selected: true, running: [
    { store: "personal", pages: 1, stats: { processes: 2, memoryBytes: 10 * 2 ** 20 } },
    { store: "project-acme-1", pages: 3, stats: { processes: 4, memoryBytes: 30 * 2 ** 20 } },
  ] };
  await mount();
  const cards = [...root.querySelectorAll(".runtime-profile")].map((c) => c.textContent);
  expect(cards.find((t) => t?.startsWith("Personal"))).toContain("1 tab open");
  expect(cards.find((t) => t?.startsWith("Projects"))).toContain("3 tabs open");
});
it("refreshes selection on engine.changed and exposes action failures", async () => {
  engine = { ...engine, downloaded: true };
  await mount();
  vi.mocked(mini.ui.engineAction).mockResolvedValue({ ok: false, error: "Engine is busy" });
  await click("Use for new tabs"); await tick(); expect(root.textContent).toContain("Engine is busy");
  engine = { ...engine, selected: true };
  await act(async () => { emit("engine.changed", {}); }); await tick();
  expect(root.textContent).toContain("Used for new tabs");
});
it("keeps a refused download as a failure with Try again across polls, until the user retries", async () => {
  await mount();
  vi.mocked(mini.ui.engineAction).mockResolvedValue({ ok: false, error: "This app cannot manage another engine." });
  await clickStarting("Download Chromium"); await tick();
  expect(root.textContent).toContain("This app cannot manage another engine.");
  expect(buttonStarting("Try again")?.textContent).toContain("200 MB");
  expect(root.querySelector("progress")).toBeNull();
  await act(async () => { emit("engine.changed", {}); }); await tick(); // a re-read returns the host's unchanged "not downloaded"
  expect(root.textContent).toContain("This app cannot manage another engine.");
  expect(buttonStarting("Try again")).toBeDefined();
  vi.mocked(mini.ui.engineAction).mockResolvedValue({ ok: true });
  await clickStarting("Try again"); await tick();
  expect(root.textContent).not.toContain("This app cannot manage another engine.");
});
it("does not let an action error hide a later load error, and clears it when the state changes", async () => {
  engine = { ...engine, downloaded: true };
  await mount();
  vi.mocked(mini.ui.engineAction).mockResolvedValue({ ok: false, error: "Engine is busy" });
  await click("Use for new tabs"); await tick();
  vi.mocked(mini.hostFetch).mockImplementation(async () => new Response(JSON.stringify({ error: { message: "the store is locked" } }), { status: 500 }));
  await act(async () => { emit("engine.changed", {}); }); await tick();
  // One banner at a time (no start problem here, so the action error comes first); "1 more" shows the rest in place.
  const alerts = () => [...root.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
  expect(alerts()).toHaveLength(1);
  expect(alerts()[0]).toContain("Engine is busy");
  await click("1 more");
  expect(alerts().some((a) => a?.includes("Engine is busy"))).toBe(true);
  expect(alerts().some((a) => a?.includes("the store is locked"))).toBe(true);
  vi.mocked(mini.hostFetch).mockImplementation(async () => new Response(JSON.stringify({ engines: [{ ...engine, selected: true }] })));
  await act(async () => { emit("engine.changed", {}); }); await tick();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(buttons().some((b) => /more$|Show less/.test(b.textContent?.trim() ?? ""))).toBe(false);
});
it("carries the host's message through a load failure, falling back to the status", async () => {
  vi.mocked(mini.hostFetch).mockImplementation(async () => new Response(JSON.stringify({ error: { message: "The store is locked." } }), { status: 500 }));
  await mount();
  expect(root.textContent).toContain("Could not load Chromium: The store is locked.");
  vi.mocked(mini.hostFetch).mockImplementation(async () => new Response("<html>", { status: 502 }));
  await click("Try again"); await tick();
  expect(root.textContent).toContain("Could not load Chromium. Mini answered 502.");
});
it("keeps the rare actions in one More menu when healthy and the default", async () => {
  engine = { ...engine, downloaded: true, selected: true };
  await mount();
  expect(more()?.getAttribute("aria-haspopup")).toBe("menu");
  await openMore();
  expect(menuItems()).toEqual(["Check that it starts", "Remove Chromium…"]);
  await clickMenu("Check that it starts");
  expect(mini.ui.engineAction).toHaveBeenLastCalledWith({ action: "check", engineId: mini.app.id });
  expect(document.querySelector('[role="menu"]')).toBeNull();
});
it("keeps every recovery reachable from More when Chromium can't start and is not the default", async () => {
  engine = { ...engine, downloaded: true, startError: { message: "Runtime failed to start" } };
  await mount();
  expect(root.querySelector("h2")?.textContent).toBe("Chromium can't start");
  await openMore();
  expect(menuItems()).toEqual(["Download again", "Use Built-in", "Open browser", "Use for new tabs", "Remove Chromium…"]);
  await clickMenu("Use for new tabs");
  expect(mini.ui.engineAction).toHaveBeenLastCalledWith({ action: "switch", engineId: mini.app.id });
  await openMore(); await clickMenu("Open browser");
  expect(mini.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main" });
  await click("Try again");
  expect(mini.ui.engineAction).toHaveBeenLastCalledWith({ action: "check", engineId: mini.app.id });
});
it("shows only what applies in each state, with one primary button at most", async () => {
  const primaries = () => root.querySelectorAll("button.btn.primary").length;
  await mount();
  expect(more()).toBeNull(); expect(root.querySelector(".runtime-note")).toBeNull();
  expect(button("Remove")).toBeUndefined(); expect(button("Open browser")).toBeUndefined();
  expect(root.querySelector(".runtime-status")?.textContent).toBe("Not downloaded");
  expect(primaries()).toBe(1);
  await act(async () => { emit("engine.progress", { id: mini.app.id, phase: "downloading", received: 50 * 2 ** 20, total: 200 * 2 ** 20 }); });
  expect(root.querySelector(".runtime-status")).toBeNull(); expect(more()).toBeNull(); expect(primaries()).toBe(0);
  act(() => render(null, root));
  engine = { ...engine, available: false, reason: "No build for this computer." };
  await mount();
  expect(buttonStarting("Download Chromium")).toBeUndefined();
  expect(root.querySelector(".runtime-status")?.textContent).toBe("No build for this computer.");
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(primaries()).toBe(1);
  // A computer that cannot run it still gets a way on.
  expect(buttons().some((b) => ["Open browser", "Use Built-in"].includes(b.textContent?.trim() ?? ""))).toBe(true);
  act(() => render(null, root));
  engine = { ...engine, available: true, downloaded: true };
  await mount();
  expect(root.querySelector(".runtime-note")?.textContent).toBe("Tabs already open keep their current engine.");
  expect(button("Use for new tabs")?.title).toBe("Make Chromium the default engine for new tabs");
  expect(primaries()).toBe(1);
});
it("keeps the numbers in a closed Details row", async () => {
  engine = { ...engine, downloaded: true, running: [{ store: "personal", pages: 3 }] };
  await mount();
  expect(detailsBody().hidden).toBe(true);
  expect(root.querySelector(".runtime-details .mini-disc-sub")?.textContent).toBe("3 tabs open");
  act(() => render(null, root));
  engine = { ...engine, running: [] };
  await mount();
  expect(root.querySelector(".runtime-details .mini-disc-sub")).toBeNull();
  await openDetails();
  expect(detailsBody().hidden).toBe(false);
  expect(detailsBody().textContent).toContain("No Chromium tabs are open.");
  expect(detailsBody().textContent).toContain("Version123");
});
it("closes the remove confirm with Keep and removes nothing", async () => {
  engine = { ...engine, downloaded: true, selected: true };
  await mount();
  await openMore(); await clickMenu("Remove Chromium…");
  expect(root.querySelector(".runtime-confirm")).not.toBeNull();
  expect(more()).toBeNull();
  await click("Keep");
  expect(root.querySelector(".runtime-confirm")).toBeNull();
  expect(mini.ui.engineAction).not.toHaveBeenCalled();
});
it("says the default in the frame subtitle", async () => {
  engine = { ...engine, downloaded: true, selected: true };
  await mount();
  expect(mini.ui.setTitle).toHaveBeenLastCalledWith("Chromium", "Downloaded · Used for new tabs");
});
