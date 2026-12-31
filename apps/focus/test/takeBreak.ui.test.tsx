// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const MIN = 60_000, START = new Date(2026, 5, 3, 10).getTime();
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const find = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const go = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };
const caption = () => root.querySelector(".dial-caption")?.textContent;
const toBreak = async () => { await mount(); await press("Start"); await go(5 * MIN); await press("Finish early"); await press("Take a 5 min break"); };

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("a break goes on when Focus is closed and opened again, with the time it has left", async () => {
  await toBreak();
  expect(caption()).toBe("Break");
  act(() => render(null, root));
  await go(2 * MIN);
  await mount();
  expect(caption()).toBe("Break");
  expect(root.querySelector(".time")?.textContent).toBe("3:00");
  await go(3 * MIN);
  expect(caption()).toBe("Deep block");
  expect(host.store().has("focus.break")).toBe(false);
});

it("End break and starting a block both end it for good", async () => {
  await toBreak();
  await press("End break");
  expect(host.store().has("focus.break")).toBe(false);
  await press("Take a 5 min break");
  expect(caption()).toBe("Break");
  await press("Start another");
  expect(host.store().has("focus.break")).toBe(false);
  expect(root.querySelector(".stage-card.timer")).toBeTruthy();
});

it("still counts down on the screen when the break could not be kept", async () => {
  await mount(); await press("Start"); await go(5 * MIN); await press("Finish early");
  host.state.failKeys = /focus\.break/;
  await press("Take a 5 min break");
  await act(async () => { host.tick(); });
  await flush();
  expect(caption()).toBe("Break");
});

it("a break whose end passed while the computer slept is over as soon as the clock is looked at", async () => {
  await mount(); await press("Start"); await go(5 * MIN); await press("Finish early");
  host.state.failKeys = /focus\.break/;
  await press("Take a 5 min break");
  // Asleep: the clock goes on, a timeout does not.
  vi.setSystemTime(Date.now() + 40 * MIN);
  await act(async () => { host.tick(); }); await flush();
  expect(caption()).toBe("Deep block");
  expect(root.textContent).toContain("Break is over. Ready for the next block.");
});

it("stops saying take a breath a quarter of an hour after the block, also when Focus is opened hours later", async () => {
  await mount(); await press("Start"); await go(5 * MIN); await press("Finish early");
  expect(root.querySelector(".done")?.textContent).toContain("Take a breath.");
  await go(14 * MIN); await act(async () => { host.tick(); });
  expect(find("Take a 5 min break")).toBeTruthy();
  await go(2 * MIN); await act(async () => { host.tick(); }); await flush();
  const ready = () => {
    expect(root.querySelector(".done-row")).toBeNull();
    expect(find("Take a 5 min break")).toBeUndefined();
    expect(find("Start 25m focus")).toBeTruthy();
  };
  ready();
  act(() => render(null, root));
  await go(5 * 60 * MIN); await mount();
  ready();
  // The block itself is still in the day's list.
  expect(root.querySelector(".recent")?.textContent).toContain("Today");
});
