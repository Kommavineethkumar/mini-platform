// @vitest-environment happy-dom
// A block that ran out while nobody looked, and one that waits during an interruption.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const MIN = 60_000, START = new Date(2026, 5, 3, 18, 40).getTime();
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const press = async (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text)); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("a block that ran out in the evening counts for that evening, also when Focus is opened the next morning", async () => {
  await mount(); await press("Start");
  act(() => render(null, root));
  vi.setSystemTime(new Date(2026, 5, 4, 9, 0));
  await mount();
  expect(root.querySelector(".recent time")?.textContent).toMatch(/^Yesterday 7:05\sPM$/);
  expect(root.querySelector(".stats")?.textContent ?? "").not.toContain("completed today");
});

it("a paused block says when it would end if you went on now, and that is later when you come back later", async () => {
  await mount(); await press("Start");
  await act(async () => { await vi.advanceTimersByTimeAsync(5 * MIN); }); await flush();
  await press("Pause");
  expect(root.querySelector(".ends")?.textContent).toMatch(/^Resume now to end at 7:05\sPM$/);
  // The minutes tick only in a window somebody sees; opened again it reads the clock.
  await act(async () => { await vi.advanceTimersByTimeAsync(10 * MIN); }); await flush(); act(() => render(null, root)); await mount();
  expect(root.querySelector(".ends")?.textContent).toMatch(/^Resume now to end at 7:15\sPM$/);
});
