import { expect, it } from "vitest";
import { bootFit, fitLine, fixAsk, readFit, type Fit } from "../src/core/sizes";

type Tap = { width: number; height: number; top?: number; visibility?: string };

function measure(taps: readonly Tap[], phone = true): Fit {
  const pending = new Map<number, () => void>();
  const payloads: string[] = [];
  let counter = 0;
  const buttons = taps.map((tap) => ({
    getBoundingClientRect: () => ({ width: tap.width, height: tap.height, top: tap.top ?? 0 }),
    visibility: tap.visibility ?? "visible",
  }));
  const win = {
    document: {
      documentElement: { clientWidth: 390, scrollWidth: 390 }, body: { getElementsByTagName: () => [] },
      querySelectorAll: () => buttons,
    },
    parent: { postMessage: (message: { payload: string }) => { payloads.push(message.payload); } },
    addEventListener: () => {},
    clearTimeout: (id: number) => { pending.delete(id); },
    setTimeout: (callback: () => void) => { pending.set(++counter, callback); return counter; },
    getComputedStyle: (button: (typeof buttons)[number]) => ({ visibility: button.visibility }),
  };
  bootFit(win as unknown as Window, { channel: "fixture", phone, minTap: 32, maxWords: 40 });
  expect(pending.size).toBe(1);
  for (const callback of [...pending.values()]) callback();
  expect(payloads.length).toBe(1);
  const fit = readFit(JSON.parse(payloads[0]));
  if (!fit) throw new Error("Expected a synthetic fit result");
  return fit;
}

it("does not send a fix suggestion for phone controls which are only laid out, not visible", () => {
  const fit = measure([
    { width: 80, height: 14, visibility: "hidden" },
    { width: 80, height: 16, visibility: "collapse" },
  ]);
  expect(fit.small).toBe(0);
  expect(fitLine(fit)).toBe("Fits");
  expect(fixAsk({ phone: fit })).toBe("");
});

it("counts visible positive-sized short controls including ones below the fold", () => {
  const fit = measure([
    { width: 60, height: 20 },
    { width: 60, height: 24, top: 1100 },
    { width: 60, height: 12, visibility: "hidden" },
    { width: 60, height: 12, visibility: "collapse" },
    { width: 60, height: 32 },
    { width: 60, height: 0 },
    { width: 0, height: 20 },
  ]);
  expect(fit.small).toBe(2);
  expect(fitLine(fit)).toBe("2 buttons are small to tap.");
  expect(fixAsk({ phone: fit })).toContain("2 buttons are too small to tap");
});

it("still omits small-control counting outside phone sizing", () => {
  const fit = measure([{ width: 60, height: 20 }], false);
  expect(fit.small).toBe(0);
});
