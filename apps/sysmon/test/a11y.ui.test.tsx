// @vitest-environment happy-dom
// What a screen reader is told in System Monitor: each figure with its name, the charts sample by sample, and what an action did.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import { LineChart } from "../src/ui/LineChart";
import type { Actions } from "../src/ui/Diagnostics";
import { fakeDeps, settle, snapshot } from "./fixtures";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const host = document.body.appendChild(document.createElement("div"));
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
afterEach(() => { render(null, host); if (realParent) Object.defineProperty(window, "parent", realParent); });
const q = (s: string) => must(host.querySelector<HTMLElement>(s));

async function mount() {
  const f = fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 3000 }), snapshot({ t: 5000 })]);
  const live = new Live(f.deps);
  await live.start(); await f.fire(2000); await f.fire(2000);
  const actions: Actions = { copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })) };
  await act(() => { render(<App mode="diagnostics" live={live} actions={actions} appVersion="1.0.0" openDiagnostics={() => {}} />, host); });
}

it("pairs each figure with its name and has a heading to jump to inside Mini", async () => {
  Object.defineProperty(window, "parent", { configurable: true, get: () => ({}) as Window });
  await mount();
  expect(q("h1.sr-only").textContent).toBe("Diagnostics");
  const tiles = [...host.querySelectorAll("dl.tiles > div")].map((t) => [t.querySelector("dt")?.textContent, t.querySelector("dd")?.textContent]);
  expect(tiles.map((t) => t[0])).toEqual(["Processor", "Memory", "Disk", "Health"]);
  expect(tiles[1]?.[1]).toBe("640 MB");
});

it("reads a chart one sample per arrow key and stays quiet as new samples arrive", async () => {
  const draw = (values: number[]) => act(() => render(<LineChart times={values.map((_, i) => i * 1000)} floor={1} label="Memory use" format={(v) => `${v} MB`}
    series={[{ id: "m", name: "Mini", slot: 1, values, current: 0 }, { id: "w", name: "Web pages", slot: 2, values: values.map(() => null), current: 0 }] as never} />, host));
  await draw([10, 20, 30]);
  const chart = q('[role="slider"]');
  expect(chart.getAttribute("aria-valuetext")).toBe("Latest sample");
  await act(() => { chart.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
  const heard = must(chart.getAttribute("aria-valuetext"));
  expect(heard).toMatch(/Mini 20 MB, Web pages not measured$/);
  await draw([20, 30, 40]);
  expect(chart.getAttribute("aria-valuetext")).toBe(heard);
  expect(host.querySelector(".tip")?.getAttribute("aria-hidden")).toBe("true");
});

it("says what an action did from a line that was there before it", async () => {
  await mount();
  const line = q("main > [role=status]");
  expect(line.textContent).toBe("");
  await act(() => { must(host.querySelector<HTMLElement>('button[aria-label="More"]')).click(); });
  await act(async () => { must([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent === "Copy diagnostics")).click(); await settle(); });
  expect(line.isConnected).toBe(true);
  expect(line.textContent).toMatch(/^Diagnostics copied/);
});

it("names the processes table and says how it is sorted", async () => {
  await mount();
  const table = q('table[aria-label="Processes"]');
  expect(table.querySelector("[aria-sort]")).toBeNull();
  await act(() => { must([...host.querySelectorAll("button")].find((b) => b.textContent === "Memory")).click(); });
  const sorted = [...table.querySelectorAll("[aria-sort]")];
  expect(sorted.map((h) => [h.textContent, h.getAttribute("aria-sort")])).toEqual([["Memory", "descending"]]);
});
