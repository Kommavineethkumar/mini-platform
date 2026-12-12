// @vitest-environment happy-dom
// The pulse strip's refresh timer: SDK-paced (no timer while the frame is parked, no catch-up tick on return, because the
// Store's own resume reloads the pulse), at the existing pulse period.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  calls: [] as { ms: number; opts: unknown }[],
  stop: vi.fn(),
  tick: null as null | (() => void),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    activeInterval: (fn: () => void, ms: number, opts: unknown) => { sdk.tick = fn; sdk.calls.push({ ms, opts }); return sdk.stop; },
  },
}));

import { useSetupAndPulse } from "../src/ui/Setup";
import type { Store } from "../src/store";

function Probe({ store }: { store: Store }) { useSetupAndPulse(store); return null; }

afterEach(() => { sdk.calls.length = 0; sdk.stop.mockClear(); sdk.tick = null; });

it("polls the pulse through mini.activeInterval with resume \"never\" and stops it on unmount", () => {
  const store = { hidden: false, loadSetup: vi.fn(async () => {}), loadPulse: vi.fn(async () => {}) };
  const root = document.createElement("div");
  act(() => { render(h(Probe, { store: store as unknown as Store }), root); });

  expect(sdk.calls).toEqual([{ ms: 60_000, opts: { resume: "never" } }]);
  expect(store.loadPulse).toHaveBeenCalledTimes(1);
  sdk.tick?.();
  expect(store.loadPulse).toHaveBeenCalledTimes(2);
  // Hidden for a reason the frame's activity does not see (the lifecycle): the tick skips.
  store.hidden = true;
  sdk.tick?.();
  expect(store.loadPulse).toHaveBeenCalledTimes(2);

  act(() => { render(null, root); });
  expect(sdk.stop).toHaveBeenCalledTimes(1);
});
