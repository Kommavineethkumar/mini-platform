// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { botLook, setOverlayHold, setOverlayReady } from "@mini/kit";
import { TargetSelector } from "../src/ui/Main";

let tick = 0;
// The popup manager is shared: a press that closed a list swallows a click for a moment, so each test gets its own second.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_700_000_000_000 + ++tick * 5000); });
afterEach(() => { vi.useRealTimers(); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); });
const field = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("button.mini-listbox") as HTMLButtonElement;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const click = (el: HTMLElement) => act(() => { el.focus(); el.click(); });

it("lets the user pin a bot or return to the default agent", async () => {
  const onTarget = vi.fn();
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<TargetSelector bots={[{ id: "scout", title: "Scout" }]} target="" onTarget={onTarget} />, root));
  expect(field(root).textContent).toContain("Your main agent");
  expect(root.querySelector("label.lbl")?.textContent).toBe("Talk to");
  click(field(root));
  expect(rows().map((r) => r.textContent)).toEqual(["Your main agent", "Scout"]);
  expect(rows().map((r) => r.querySelector(".mini-bot") !== null)).toEqual([false, true]);
  click(rows()[1]);
  expect(onTarget).toHaveBeenCalledWith("scout");
  await act(() => render(<TargetSelector bots={[{ id: "scout", title: "Scout" }]} target="scout" onTarget={onTarget} />, root));
  expect(field(root).textContent).toContain("Scout");
  click(field(root));
  click(rows()[0]);
  expect(onTarget).toHaveBeenLastCalledWith("");
  await act(() => render(null, root)); root.remove();
});

const face = (root: HTMLElement) => root.querySelector<HTMLElement>(".mini-bot");

it("draws the pinned bot's avatar from its look, a different face for another bot, and one from its id without a look", async () => {
  const bots = [{ id: "scout", title: "Scout", look: { seed: "s1", hue: 210 } }, { id: "relay", title: "Relay", look: { seed: "s2", hue: 40 } }, { id: "old", title: "Old" }];
  const root = document.createElement("div"); document.body.append(root);
  const draw = async (target: string) => { await act(() => render(<TargetSelector bots={bots} target={target} onTarget={() => {}} />, root)); return face(root); };
  const scout = await draw("scout");
  expect(scout?.style.getPropertyValue("--bot-h")).toBe("210");
  const scoutStyle = scout?.getAttribute("style");
  const relay = await draw("relay");
  expect(relay?.style.getPropertyValue("--bot-h")).toBe("40");
  expect(relay?.getAttribute("style")).not.toBe(scoutStyle);
  expect((await draw("old"))?.style.getPropertyValue("--bot-h")).toBe(String(botLook("old").hue));
  expect(await draw("")).toBeNull();
  await act(() => render(null, root)); root.remove();
});

it("draws the pinned bot's own picture when one was read, and the generated face when not", async () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo=";
  const bots = [{ id: "scout", title: "Scout", look: { seed: "s1", hue: 210, picture: true as const } }];
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<TargetSelector bots={bots} target="scout" onTarget={() => {}} pictures={{ scout: PNG }} />, root));
  expect(root.querySelector<HTMLImageElement>("img.mini-bot-pic")?.getAttribute("src")).toBe(PNG);
  await act(() => render(<TargetSelector bots={bots} target="scout" onTarget={() => {}} pictures={{}} />, root));
  expect(root.querySelector("img.mini-bot-pic")).toBeNull();
  expect(root.querySelector<HTMLElement>(".mini-bot")?.style.getPropertyValue("--bot-h")).toBe("210");
  await act(() => render(null, root)); root.remove();
});
