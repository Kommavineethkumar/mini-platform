// @vitest-environment happy-dom
// Reading Diagnostics while its numbers go on: rows stay under the hand, a chart keeps to the time, and choices are remembered.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nearestIndex, places, xAt, type Box } from "../src/core/chart";
import { appName } from "../src/core/format";
import { recent, type Point } from "../src/core/model";
import { summaryWidget } from "../src/core/widgets";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import { clearedWords } from "../src/ui/Diagnostics";
import { LineChart } from "../src/ui/LineChart";
import { fakeDeps, snapshot } from "./fixtures";

const MB = 1024 * 1024;
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => localStorage.clear());
afterEach(() => act(() => render(null, root)));

/** The same snapshot with other sizes, by the id of the part. */
const sized = (t: number, mb: Record<string, number>) => { const s = snapshot({ t }); return { ...s, groups: s.groups.map((g) => ({ ...g, rssBytes: (mb[g.id] ?? g.rssBytes / MB) * MB })) }; };
async function mount(...snaps: ReturnType<typeof snapshot>[]) {
  const f = fakeDeps(snaps), live = new Live(f.deps);
  await live.start();
  await act(() => { render(<App mode="diagnostics" live={live} actions={{ copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn(async () => ({ freedBytes: 0, folders: 0, skippedRunning: [] })) }} appVersion="1" openDiagnostics={vi.fn()} />, root); });
  return { next: () => act(async () => { await live.tick(); }) };
}
const list = () => root.querySelector<HTMLElement>('ul[aria-label="Memory by part of Mini"]')!;
const parts = () => [...list().querySelectorAll(".bar-name")].map((e) => e.textContent);
const groups = () => [...root.querySelectorAll<HTMLElement>("tr[data-group]")].map((r) => r.dataset.group);
const press = (words: string) => act(async () => { [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === words)!.click(); });

describe("rows under a hand", () => {
  const a = sized(1000, { webview: 300, terminal: 290 }), b = sized(3000, { webview: 290, terminal: 300 }), c = sized(5000, { webview: 280, terminal: 310 });

  it("the parts of Mini keep their order while the pointer is on them, with new numbers, and are put in order after", async () => {
    const { next } = await mount(a, b, c);
    const first = parts();
    expect(first.indexOf("Web pages")).toBeLessThan(first.indexOf("Terminals"));
    await act(() => { list().dispatchEvent(new Event("pointerenter")); });
    await next();
    expect(parts()).toEqual(first);
    expect(list().textContent).toContain("290 MB");
    await act(() => { list().dispatchEvent(new Event("pointerleave")); });
    await next();
    expect(parts().indexOf("Terminals")).toBeLessThan(parts().indexOf("Web pages"));
  });

  it("the processes do too, but another order the person asks for counts at once", async () => {
    const { next } = await mount(a, b, c);
    await press("Memory");
    const body = root.querySelector<HTMLElement>("tr[data-group]")!.parentElement!, first = groups();
    await act(() => { body.dispatchEvent(new Event("pointerenter")); });
    await next();
    expect(groups()).toEqual(first);
    await press("Name");
    expect(groups()[0]).toBe("engine:dev.mini.engine.chromium");
    await press("Memory");
    expect(groups().indexOf("terminal")).toBeLessThan(groups().indexOf("webview"));
  });
});

it("the number of processes under a part leads to them: Technical details open, the filter out of the way, the row focused", async () => {
  await mount(snapshot({ t: 1000 }));
  const box = root.querySelector<HTMLInputElement>('input[aria-label="Filter processes"]')!;
  await act(() => { box.value = "zsh"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(groups()).toEqual(["terminal"]);
  await act(async () => { root.querySelector<HTMLElement>('button[aria-label="Show 2 processes of Web pages"]')!.click(); });
  await act(async () => {});
  expect(root.querySelector<HTMLDetailsElement>("details.sm-disc")!.open).toBe(true);
  expect(document.activeElement?.closest("tr")?.dataset.group).toBe("webview");
});

it("charts as tables and the order of the processes are as the person left them", async () => {
  await mount(snapshot({ t: 1000 }), snapshot({ t: 3000 }));
  await press("Memory");
  await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')!.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((m) => m.textContent?.includes("as tables"))!.click(); });
  await act(() => render(null, root));
  const { next } = await mount(snapshot({ t: 5000 }), snapshot({ t: 7000 }));
  await next();
  expect([...root.querySelectorAll("button[aria-pressed=true]")].map((b) => b.textContent)).toEqual(["Memory"]);
  expect(root.querySelector("section[aria-label=Processor] table")).not.toBeNull();
});

describe("a chart keeps to the time", () => {
  const B: Box = { w: 200, h: 100, left: 40, right: 10, top: 10, bottom: 20 };
  it("a minute nobody looked is as wide as any other", () => {
    const at = places([0, 60_000, 62_000, 64_000, 120_000]);
    expect(at[1]).toBe(0.5);
    expect(xAt(B, 1, 5, at)).toBe(115);
    expect(nearestIndex(B, 118, 5, at)).toBe(2);
    expect(nearestIndex(B, 80, 5, at)).toBe(1);
    expect(nearestIndex(B, 40, 5, at)).toBe(0);
    expect(places([5, 5])).toEqual([0, 1]);
  });
  it("and what was read hours ago does not squeeze the last minutes", () => {
    const p = (t: number): Point => ({ t, cpu: 1, rss: 1, g: {} });
    expect(recent([p(0), p(7_200_000), p(7_260_000)]).map((x) => x.t)).toEqual([7_200_000, 7_260_000]);
  });
  it("a sample a person stopped at stays the one they read while new ones come", async () => {
    const draw = (times: number[]) => act(() => { render(<LineChart times={times} series={[{ id: "m", name: "Mini", slot: 0, values: times.map((t) => t / 1000), current: 1 }]} format={(v) => `${v}%`} floor={10} label="x" />, root); });
    await draw([1000, 3000, 5000, 7000]);
    const svg = root.querySelector("svg")!;
    await act(() => { svg.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(root.querySelector(".tip b")!.textContent).toBe("5%");
    await draw([3000, 5000, 7000, 9000]);
    expect(root.querySelector(".tip b")!.textContent).toBe("5%");
    await draw([7000, 9000, 11_000]);
    expect(root.querySelector(".tip")).toBeNull();
  });
});

it("a browser that kept its cache is named, also when others were cleared", () => {
  const c = "dev.mini.engine.chromium";
  expect(clearedWords({ freedBytes: 90 * MB, folders: 2, skippedRunning: [c] })).toBe("Cleared 90 MB of caches. Chromium is still running, so its cache was kept.");
  expect(clearedWords({ freedBytes: 0, folders: 0, skippedRunning: [c] })).toBe("Chromium is still running, so its cache was kept. Close the pages open in it and try again.");
  expect(clearedWords({ freedBytes: 0, folders: 0, skippedRunning: [c, "com.acme.servo"] })).toBe("Chromium and Servo are still running, so their caches were kept. Close the pages open in them and try again.");
  expect(clearedWords({ freedBytes: 90 * MB, folders: 2, skippedRunning: [] })).toBe("Cleared 90 MB of caches.");
  expect(clearedWords({ freedBytes: 0, folders: 0, skippedRunning: [] })).toBe("There were no caches to clear.");
});

it("apps go by their names, and nobody else's passes for one of Mini's", () => {
  expect(["dev.mini.keepintouch", "dev.mini.voice", "dev.acme.maps", "dev.acme.notes"].map(appName)).toEqual(["Keep in touch", "Voice", "Maps", "Notes (not from Mini)"]);
});

it("the widget says how long ago, since its worker does not know the reader's clock", () => {
  const s = snapshot(), at = (ago: number) => ({ t: s.t - ago, cpu: 3, rssBytes: 1, g: {} });
  const w = summaryWidget(s, { intervalMs: 2000, capacity: 150, samples: [at(240_000), at(40_000), at(0)] } as never);
  expect(w.series![0]!.points.map((p) => p[0])).toEqual(["4 min ago", "40 s ago", "now"]);
});
