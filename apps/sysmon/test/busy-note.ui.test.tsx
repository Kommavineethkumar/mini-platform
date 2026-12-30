// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import type { MetricsSnapshot } from "../src/core/types";
import { fakeDeps, snapshot } from "./fixtures";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
const GB = 1024 ** 3;
const at = (t: number, id: string, rssBytes: number): MetricsSnapshot => { const s = snapshot({ t }); return { ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, rssBytes } : g)) }; };
const note = () => root.querySelector<HTMLElement>('[data-testid="busy-note"]');
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label); if (!b) throw new Error(`no ${label}`); return b; };

async function mount(snaps: (MetricsSnapshot | Error)[], pond = false) {
  const live = new Live(fakeDeps((n) => snaps[Math.min(n, snaps.length - 1)] ?? new Error("none")).deps);
  await live.start();
  const openPage = vi.fn();
  const actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })), openPage };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1" openDiagnostics={vi.fn()} pond={pond} />, root); });
  return { openPage, look: () => act(async () => { await live.tick(); }) };
}

it("says nothing while Mini is calm", async () => {
  await mount([snapshot({ t: 1000 })]);
  expect(note()).toBeNull();
});

it("names the part and what helps, opens the page for it, and then says what it came down to", async () => {
  const { openPage, look } = await mount([at(1000, "host", 2 * GB), at(3000, "host", 0.2 * GB)]);
  expect(note()?.textContent).toContain("Mini itself is using a lot of memory.");
  expect(note()?.textContent).toContain("2 GB of memory now. Close panes you are done with.");
  await act(() => { button("Open Background tasks").click(); });
  expect(openPage).toHaveBeenCalledWith({ view: "settings", params: { section: "running" } });
  await look();
  expect(note()?.textContent).toContain("Mini is back to normal.");
  expect(note()?.textContent).toContain("1.8 GB less than at its highest");
  expect(note()?.textContent).not.toContain("Close panes");
  await act(() => { button("Close this note").focus(); button("Close this note").click(); });
  expect(note()).toBeNull();
  expect(document.activeElement).toBe(button("More"));
});

it("closed, it stays closed at the next reading", async () => {
  const { look } = await mount([at(1000, "webview", 2 * GB), at(3000, "webview", 2.1 * GB)]);
  await act(() => { button("Close this note").click(); });
  await look();
  expect(note()).toBeNull();
});

it("leaves its place to an error, and to the pond's own sentence", async () => {
  const { look } = await mount([at(1000, "webview", 2 * GB), new Error("Mini did not answer.")]);
  expect(note()).not.toBeNull();
  await look();
  expect(note()).toBeNull();
  expect(root.querySelectorAll(".mini-banner")).toHaveLength(1);
  render(null, root);
  await mount([at(1000, "webview", 2 * GB)], true);
  expect(note()).toBeNull();
});

it("does not say that all is well beside a note that says a part is busy", async () => {
  const { look } = await mount([at(1000, "webview", 2 * GB), at(3000, "webview", 0.2 * GB)]);
  expect(root.textContent).not.toContain("running smoothly");
  await look();
  expect(root.textContent).toContain("running smoothly");
});

it("does not say that all is well while Mini does not answer", async () => {
  const { look } = await mount([at(1000, "webview", 0.2 * GB), new Error("Mini is not answering."), at(3000, "webview", 0.2 * GB)]);
  expect(root.textContent).toContain("running smoothly");
  await look();
  expect(root.textContent).toContain("Mini is not answering.");
  expect(root.textContent).not.toContain("running smoothly");
  await look();
  expect(root.textContent).toContain("running smoothly");
});
