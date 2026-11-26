// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ModeNav } from "../src/ui/Main";

it("marks the chosen mode as pressed and switches on click", async () => {
  const onSection = vi.fn();
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<ModeNav section="live" onSection={onSection} />, root));
  const [talk, debrief] = [...root.querySelectorAll("button")];
  expect([talk.getAttribute("aria-pressed"), debrief.getAttribute("aria-pressed")]).toEqual(["true", "false"]);
  act(() => debrief.click());
  expect(onSection).toHaveBeenCalledWith("debrief");
  await act(() => render(<ModeNav section="debrief" onSection={onSection} />, root));
  expect([talk.getAttribute("aria-pressed"), debrief.getAttribute("aria-pressed")]).toEqual(["false", "true"]);
  await act(() => render(null, root)); root.remove();
});
