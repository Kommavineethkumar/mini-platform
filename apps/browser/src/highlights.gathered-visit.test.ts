// @vitest-environment node
import { expect, it, vi } from "vitest";
import {
  captureGatheredJumpVisit,
  isGatheredJumpVisit,
  jumpFor,
  pendingJump,
  readerJump,
  requestJump,
} from "./highlights";
import { settings } from "./state";

vi.mock("./state", async () => {
  const { signal } = await import("@preact/signals");
  return { settings: signal({ labsGathered: false, labsTypeset: false }) };
});

vi.mock("./mini", () => ({
  mini: new Proxy({}, {
    get() { throw new Error("Gathered visit-state test must never use the host."); },
  }),
}));

it("retires both Gathered jump records on Off and accepts a fresh visit after On", () => {
  const url = "https://reading-fixture.invalid/notes";
  const at = 10;
  const setGathered = (on: boolean) => { settings.value = { ...settings.peek(), labsGathered: on }; };

  expect(captureGatheredJumpVisit()).toBeNull();
  expect(pendingJump.peek()).toBeNull();
  expect(readerJump.peek()).toBeNull();
  try {
    setGathered(true);
    const original = captureGatheredJumpVisit();
    expect(original).not.toBeNull();
    expect(isGatheredJumpVisit(original)).toBe(true);
    expect(requestJump(url, "old-quote", at)).toBe(true);
    readerJump.value = { tabId: "synthetic-existing-tab", url, started: false, at };
    expect(jumpFor(url, at)?.id).toBe("old-quote");
    expect(readerJump.peek()?.url).toBe(url);

    setGathered(false);
    expect(captureGatheredJumpVisit()).toBeNull();
    expect(isGatheredJumpVisit(original)).toBe(false);
    expect(pendingJump.peek()).toBeNull();
    expect(readerJump.peek()).toBeNull();

    setGathered(true);
    const fresh = captureGatheredJumpVisit();
    expect(fresh).not.toBeNull();
    expect(fresh).not.toBe(original);
    expect(isGatheredJumpVisit(original)).toBe(false);
    expect(isGatheredJumpVisit(fresh)).toBe(true);
    expect(jumpFor(url, at)).toBeNull();
    expect(readerJump.peek()).toBeNull();
    expect(requestJump(url, "fresh-quote", at + 1)).toBe(true);
    expect(jumpFor(url, at + 1)?.id).toBe("fresh-quote");
  } finally {
    setGathered(false);
  }
});
