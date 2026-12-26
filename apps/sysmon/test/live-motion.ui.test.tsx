// @vitest-environment happy-dom
// What moves on Diagnostics: what a press changed. What a reading changed by itself only fades, or is simply there.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import { fakeDeps, snapshot } from "./fixtures";

const MB = 1024 * 1024;
const root = document.body.appendChild(document.createElement("div"));
const animate = HTMLElement.prototype.animate;
/** What was animated, and from what. */
let played: { el: HTMLElement; from: Record<string, unknown> }[] = [];
beforeEach(() => {
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) {
    played.push({ el: this, from: (frames as Record<string, unknown>[])[0] ?? {} });
    return { cancel() {}, finish() {}, addEventListener() {}, finished: new Promise(() => {}), onfinish: null, oncancel: null } as unknown as Animation;
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 100 + 50 * [...(this.parentElement?.children ?? [])].indexOf(this), 300, 40);
  });
});
afterEach(() => { act(() => render(null, root)); HTMLElement.prototype.animate = animate; vi.restoreAllMocks(); });

const words = () => played.map((p) => p.el.textContent ?? "");
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;
const cleared = (t: number) => { const s = snapshot({ t }); return { ...s, disk: { ...s.disk, totalBytes: 1920 * MB, categories: s.disk.categories.map((c) => (c.id === "caches" ? { ...c, bytes: 20 * MB, clearableBytes: 0 } : c)) } }; };

async function mount(snaps: ReturnType<typeof snapshot>[], clearCaches = vi.fn(async () => ({ freedBytes: 380 * MB, folders: 3, skippedRunning: [] as string[] }))) {
  const live = new Live(fakeDeps(snaps).deps);
  await live.start();
  await act(() => { render(<App mode="diagnostics" live={live} actions={{ copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches }} appVersion="1" openDiagnostics={vi.fn()} />, root); });
  played = [];
  return live;
}

it("clearing caches: the question comes in, the button says it runs, and the sizes roll to what is left", async () => {
  let done = (_: { freedBytes: number; folders: number; skippedRunning: string[] }) => {};
  await mount([snapshot({ t: 1000 }), cleared(3000)], vi.fn(() => new Promise<{ freedBytes: number; folders: number; skippedRunning: string[] }>((r) => { done = r; })));
  await act(async () => { button("Clear cache…").click(); });
  expect(played.some((p) => p.el.classList.contains("confirm") && p.from.opacity === 0)).toBe(true);
  await act(async () => { button("Clear caches").click(); });
  expect(button("Clearing…").disabled).toBe(true);
  played = [];
  await act(async () => { done({ freedBytes: 380 * MB, folders: 3, skippedRunning: [] }); await new Promise((r) => setTimeout(r, 0)); });
  expect(root.querySelector(".confirm")).toBeNull();
  expect(words()).toContain("Cleared 380 MB of caches.");
  expect(played.some((p) => p.el.closest(".tile-v"))).toBe(true);
  expect(played.some((p) => p.el.closest(".bar-val"))).toBe(true);
  // The figures are whole again for whoever reads or copies them.
  expect(root.querySelector('[aria-label="Disk use by folder"]')?.textContent).toContain("20 MB");
});

it("a reading that comes by itself moves nothing: Mini turning busy only fades its new words in", async () => {
  const calm = snapshot({ t: 1000 });
  const busy = { ...snapshot({ t: 3000 }), health: { ...calm.health, eventLoopLagMs: 900 } };
  const live = await mount([calm, busy]);
  expect(root.querySelector(".sm-answer")?.textContent).toContain("running smoothly");
  // Past the time in which a change still counts as the answer to a press.
  vi.spyOn(performance, "now").mockReturnValue(performance.now() + 60_000);
  await act(async () => { await live.tick(); });
  expect(root.querySelector(".sm-answer")?.textContent).toContain("Mini is busy right now.");
  expect(played.map((p) => p.el.className)).toEqual(["sm-answer-t"]);
  expect(played[0]?.from).toEqual({ opacity: 0 });
});
