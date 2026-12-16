// @vitest-environment happy-dom
// Voice's bot picker reads the bots again whenever Voice comes back into sight: a bot made or renamed in Agent, the
// Portal or Recipes shows up without reopening Voice.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BotTarget } from "../src/core/handoff";
import { TargetSelector } from "../src/ui/Main";
import { useBots } from "../src/ui/useBots";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_700_000_000_000); });
afterEach(() => { vi.useRealTimers(); });
const stepClock = (ms = 350) => { vi.setSystemTime(Date.now() + ms); };

it("refreshes the bots and the pinned target on focus, on visibility and when the shell shows the view", async () => {
  let rows: BotTarget[] = [{ id: "scout", title: "Scout" }];
  let pinned = "scout";
  let shown: (() => void) | undefined;
  let offShown = 0;
  const platform = { bots: async () => rows, target: async () => pinned };
  function Picker() {
    const { bots, target, setTarget } = useBots(platform, (fn) => { shown = fn; return () => { offShown++; }; });
    return <TargetSelector bots={bots} target={target} onTarget={setTarget} />;
  }
  const root = document.createElement("div"); document.body.append(root);
  const tick = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
  const field = () => { const b = root.querySelector<HTMLButtonElement>("button.mini-listbox"); if (!b) throw new Error("no field"); return b; };
  const options = () => { act(() => { field().click(); }); const names = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent); act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); return names; };
  const selected = () => field().textContent;
  await act(() => render(<Picker />, root));
  await tick();
  expect(options()).toEqual(["Your main agent", "Scout"]);
  expect(selected()).toContain("Scout");
  // A bot made in the Portal while Voice was in the background.
  stepClock();
  rows = [...rows, { id: "release", title: "Release bot" }];
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await tick();
  expect(options()).toEqual(["Your main agent", "Scout", "Release bot"]);
  // Renamed in Agent, and pinned from another Voice view.
  stepClock();
  rows = [{ id: "scout", title: "Scout 2" }, { id: "release", title: "Release bot" }];
  pinned = "release";
  await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await tick();
  expect(options()).toEqual(["Your main agent", "Scout 2", "Release bot"]);
  expect(selected()).toContain("Release bot");
  // Deleted elsewhere: the pin falls back to the default Agent.
  stepClock();
  rows = [{ id: "scout", title: "Scout 2" }];
  await act(() => { shown?.(); });
  await tick();
  expect(options()).toEqual(["Your main agent", "Scout 2"]);
  expect(selected()).toContain("Your main agent");
  await act(() => render(null, root));
  expect(offShown).toBe(1);
  root.remove();
});

it("coalesces focus, visibilitychange, and shell shown triggers within 300ms into a single refresh", async () => {
  const bots = vi.fn(async () => [{ id: "scout", title: "Scout" }]);
  const target = vi.fn(async () => "scout");
  let shown: (() => void) | undefined;
  const platform = { bots, target };
  function Picker() {
    const state = useBots(platform, (fn) => { shown = fn; return () => {}; });
    return <TargetSelector bots={state.bots} target={state.target} onTarget={state.setTarget} />;
  }
  const root = document.createElement("div"); document.body.append(root);
  const tick = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
  await act(() => render(<Picker />, root));
  await tick();
  expect(bots).toHaveBeenCalledTimes(1);
  stepClock(350);
  await act(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    shown?.();
  });
  await tick();
  expect(bots).toHaveBeenCalledTimes(2);
  await act(() => render(null, root));
  root.remove();
});

it("shows the list at once and the pictures after, passing the ones already read back and never failing on them", async () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  const rows: BotTarget[] = [{ id: "scout", title: "Scout", look: { seed: "s1", picture: true } }];
  let release: (v: Record<string, string>) => void = () => {};
  const botPictures = vi.fn().mockImplementationOnce(() => new Promise<Record<string, string>>((r) => { release = r; }));
  const platform = { bots: async () => rows, target: async () => "scout", botPictures };
  function Picker() {
    const { bots, target, setTarget, pictures } = useBots(platform);
    return <TargetSelector bots={bots} target={target} onTarget={setTarget} pictures={pictures} />;
  }
  const root = document.createElement("div"); document.body.append(root);
  const tick = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
  const field = () => { const b = root.querySelector<HTMLButtonElement>("button.mini-listbox"); if (!b) throw new Error("no field"); return b; };
  const options = () => { act(() => { field().click(); }); const names = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent); act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); return names; };
  await act(() => render(<Picker />, root));
  await tick();
  // The picture read is still pending, and the list is already there.
  expect(options()).toEqual(["Your main agent", "Scout"]);
  expect(root.querySelector("img.mini-bot-pic")).toBeNull();
  release({ scout: PNG });
  await tick();
  expect(root.querySelector("img.mini-bot-pic")?.getAttribute("src")).toBe(PNG);
  // A refresh hands the read pictures back.
  stepClock();
  botPictures.mockImplementationOnce(async (_b: BotTarget[], have: Record<string, string>) => have);
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await tick();
  expect(botPictures).toHaveBeenLastCalledWith(rows, { scout: PNG });
  expect(root.querySelector("img.mini-bot-pic")?.getAttribute("src")).toBe(PNG);
  // A read that fails leaves the list and the faces alone.
  stepClock();
  botPictures.mockRejectedValueOnce(new Error("down"));
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await tick();
  expect(options()).toEqual(["Your main agent", "Scout"]);
  await act(() => render(null, root));
  root.remove();
});
