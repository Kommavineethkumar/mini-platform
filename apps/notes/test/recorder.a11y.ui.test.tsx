// @vitest-environment happy-dom
// The bar of a recording being made tells a screen reader what it shows: a microphone that hears nothing, and the end that comes.
import { afterEach, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { LONGEST_MS } from "../src/recordings/model";
import { Recorder } from "../src/recordings/Recorder";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const nothing = () => {};
const show = (spent: number, level: number) => act(() => render(<Recorder making={{ state: "on", since: Date.now() - spent }} levels={{ current: Array<number>(200).fill(level) }} onStop={nothing} onDrop={nothing} onAgain={nothing} onClose={nothing} />, host));
const told = () => host.querySelector('[role="status"]');

it("says that nothing is heard, and that the end is near, in the region that was there from the start", () => {
  show(1000, 0.2);
  const region = told();
  expect(region?.textContent).toBe("Recording. Press Stop to add it to the note.");
  show(6000, 0);
  expect(told()).toBe(region);
  expect(region?.textContent).toBe("Nothing is heard. Is the microphone turned on?");
  show(8000, 0.2);
  expect(region?.textContent).toBe("");
  show(LONGEST_MS - 40_000, 0.2);
  expect(region?.textContent).toBe("The recording stops by itself in less than a minute.");
  // The seconds go down in sight alone.
  const before = region?.textContent;
  show(LONGEST_MS - 20_000, 0.2);
  expect([region?.textContent, host.querySelector(".rec-note")?.textContent]).toEqual([before, expect.stringContaining("It stops by itself in")]);
});
