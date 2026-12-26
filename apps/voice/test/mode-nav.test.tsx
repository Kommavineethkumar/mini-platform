// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ModeNav } from "../src/ui/Main";

it("marks the chosen mode as selected and switches on click", async () => {
  const onSection = vi.fn();
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<ModeNav section="live" onSection={onSection} />, root));
  expect(root.querySelector('[role="tablist"]')?.getAttribute("aria-label")).toBe("Voice mode");
  const [talk, recordings, read, debrief] = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
  expect([talk.textContent, recordings.textContent, read.textContent, debrief.textContent]).toEqual(["Talk", "Recordings", "Read aloud", "Debrief"]);
  expect([talk.getAttribute("aria-selected"), debrief.getAttribute("aria-selected")]).toEqual(["true", "false"]);
  act(() => debrief.click());
  expect(onSection).toHaveBeenCalledWith("debrief");
  await act(() => render(<ModeNav section="debrief" onSection={onSection} />, root));
  expect([talk.getAttribute("aria-selected"), debrief.getAttribute("aria-selected")]).toEqual(["false", "true"]);
  await act(() => render(<ModeNav section="live" reading onSection={onSection} />, root));
  expect(read.textContent?.trim()).toBe("Read aloud, reading now");
  await act(() => render(<ModeNav section="live" recording onSection={onSection} />, root));
  expect(recordings.textContent?.trim()).toBe("Recordings, recording now");
  await act(() => render(null, root)); root.remove();
});
