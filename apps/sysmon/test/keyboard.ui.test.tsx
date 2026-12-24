// @vitest-environment happy-dom
// System Monitor from the keyboard alone: a question takes focus and gives it back, Escape answers it, and nothing that goes once
// pressed leaves the person without focus.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import type { Actions } from "../src/ui/Diagnostics";
import { fakeDeps, settle, snapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const flush = () => act(async () => { await settle(); });
const button = (text: string) => { const b = [...host.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent?.trim() === text); if (!b) throw new Error(`Missing ${text}`); return b; };
const press = async (b: HTMLElement) => { act(() => b.focus()); await act(async () => b.click()); await flush(); };
const at = () => document.activeElement?.textContent?.trim();

async function mount(o: Partial<Actions> = {}, pond = false) {
  const snap = (t: number) => { const s = snapshot({ t }); return pond ? { ...s, groups: s.groups.map((g) => (g.id === "webview" ? { ...g, rssBytes: 1.4 * 1024 ** 3 } : g)) } : s; };
  const f = fakeDeps([snap(1000), snap(3000), snap(5000)]);
  const live = new Live(f.deps);
  await live.start();
  await f.fire(2000); await f.fire(2000);
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 1024, folders: 1, skippedRunning: [] })), ...o };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={() => {}} pond={pond} />, host); });
  await flush();
  return actions;
}

it("asks about clearing the caches with focus on the answer that keeps them; Escape gives it, and focus goes back", async () => {
  const actions = await mount();
  await press(button("Clear cache…"));
  expect(at()).toBe("Keep caches");
  await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  expect(at()).toBe("Clear cache…");
  expect(actions.clearCaches).not.toHaveBeenCalled();
  await press(button("Clear cache…"));
  await press(button("Clear caches"));
  expect(actions.clearCaches).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(host.querySelector('section[aria-label="Disk"]'));
});

it("puts focus on the report to copy by hand when copying is refused, and back on the button after Done", async () => {
  await mount({ copy: async () => false });
  const found = (el: HTMLElement | null | undefined): HTMLElement => { if (!el) throw new Error("not on the page"); return el; };
  await press(found(host.querySelector<HTMLElement>('button[aria-label="More"]')));
  await press(found([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent === "Copy diagnostics")));
  expect(document.activeElement).toBe(host.querySelector("textarea.report"));
  await press(button("Done"));
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
});

it("stays with the part of the pond that Show and Close are about", async () => {
  await mount({}, true);
  await press(button("Show Web pages"));
  expect((document.activeElement as HTMLElement).dataset.id).toBe("webview");
  await press(button("Close"));
  expect(host.querySelector("#pond-detail")).toBeNull();
  expect((document.activeElement as HTMLElement).dataset.id).toBe("webview");
});

it("can scroll a table wider than its pane, and Show all processes goes to the filter it cleared", async () => {
  await mount();
  await act(() => { const d = host.querySelector<HTMLDetailsElement>("details.sm-disc"); if (d) { d.open = true; d.dispatchEvent(new Event("toggle")); } });
  await flush();
  const wraps = () => [...host.querySelectorAll<HTMLElement>(".tbl-wrap")];
  expect(wraps().map((w) => w.tabIndex)).toEqual([0]);
  const filter = host.querySelector<HTMLInputElement>(".sm-filter input");
  if (!filter) throw new Error("Missing the filter");
  await act(async () => { filter.value = "zzzz"; filter.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(button("Show all processes"));
  expect(filter.value).toBe("");
  expect(document.activeElement).toBe(filter);
});
