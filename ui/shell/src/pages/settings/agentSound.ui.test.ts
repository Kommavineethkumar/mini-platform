// @vitest-environment happy-dom
// Settings › Notifications: the sound for a finished agent can be heard before it is chosen, and hearing it changes nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const chime = vi.hoisted(() => vi.fn());
vi.mock("../../state/agentChime", () => ({ playChime: chime }));

import { api } from "../../api/client";
import { finishedSound } from "../../state/agentAttention";
import { must } from "../../testSupport";
import { AgentSound } from "./AgentSound";

let root: HTMLElement;
beforeEach(() => { chime.mockClear(); finishedSound.value = false; root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(AgentSound, {}), root)); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("Play it plays the sound once and leaves the switch as it is", () => {
  const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  const play = must([...root.querySelectorAll("button")].find((b) => b.textContent === "Play it"));
  // The name a screen reader says starts with the word on the button.
  expect(play.getAttribute("aria-label")).toMatch(/^Play it/);
  act(() => play.click());
  expect(chime).toHaveBeenCalledTimes(1);
  expect(finishedSound.value).toBe(false);
  expect(save).not.toHaveBeenCalled();
});
