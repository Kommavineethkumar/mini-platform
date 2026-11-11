// @vitest-environment happy-dom
// Voice's bot picker reads the bots again whenever Voice comes back into sight: a bot made or renamed in Agent, the
// Portal or Recipes shows up without reopening Voice.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { BotTarget } from "../src/core/handoff";
import { TargetSelector } from "../src/ui/Main";
import { useBots } from "../src/ui/useBots";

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
  const options = () => [...root.querySelectorAll("option")].map((o) => o.textContent);
  const selected = () => root.querySelector<HTMLSelectElement>('select[aria-label="Voice target"]')!.value;
  await act(() => render(<Picker />, root));
  await tick();
  expect(options()).toEqual(["Default Agent", "Scout"]);
  expect(selected()).toBe("scout");
  // A bot made in the Portal while Voice was in the background.
  rows = [...rows, { id: "release", title: "Release bot" }];
  await act(() => { window.dispatchEvent(new Event("focus")); });
  await tick();
  expect(options()).toEqual(["Default Agent", "Scout", "Release bot"]);
  // Renamed in Agent, and pinned from another Voice view.
  rows = [{ id: "scout", title: "Scout 2" }, { id: "release", title: "Release bot" }];
  pinned = "release";
  await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await tick();
  expect(options()).toEqual(["Default Agent", "Scout 2", "Release bot"]);
  expect(selected()).toBe("release");
  // Deleted elsewhere: the pin falls back to the default Agent.
  rows = [{ id: "scout", title: "Scout 2" }];
  await act(() => { shown?.(); });
  await tick();
  expect(options()).toEqual(["Default Agent", "Scout 2"]);
  expect(selected()).toBe("");
  await act(() => render(null, root));
  expect(offShown).toBe(1);
  root.remove();
});
