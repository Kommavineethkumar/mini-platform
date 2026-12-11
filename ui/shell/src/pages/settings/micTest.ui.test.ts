// @vitest-environment happy-dom
// SET-19, Settings › Voice › Test the microphone, rendered with fake parts: the meter follows the local level, heard text shows only
// with an on-device recognizer, the microphone is let go on Stop and when the page goes, and a refused microphone is said plainly.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { MicTest, type MicTestDeps } from "./Voice";
import { HEARD_NEEDS_LOCAL, MIC_DENIED } from "./micTestModel";

let root: HTMLElement;
let stopped: number;
let onText: ((t: string) => void) | undefined;
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const testButton = () => root.querySelector<HTMLButtonElement>('[data-setting="voice-test"] button:not(.set-help-btn)') as HTMLButtonElement;
const deps = (o: Partial<MicTestDeps> = {}): MicTestDeps => ({
  openLevel: vi.fn(async () => ({ level: () => 0.25, stop: () => { stopped++; } })),
  recognizer: vi.fn(async () => null),
  ...o,
});

beforeEach(() => { stopped = 0; onText = undefined; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("shows a level meter from the chosen device and says heard text needs on-device recognition", async () => {
  const d = deps();
  act(() => render(h(MicTest, { deviceId: "usb-1", lang: "en-US", deps: d }), root));
  await act(async () => { testButton().click(); });
  await settle();
  expect(d.openLevel).toHaveBeenCalledWith("usb-1");
  expect(d.recognizer).toHaveBeenCalledWith("en-US");
  await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  const meter = root.querySelector('[aria-label="Microphone level"]');
  expect(Number(meter?.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
  expect(root.textContent).toContain(HEARD_NEEDS_LOCAL);
  expect(root.textContent).not.toContain("Heard:");
  await act(async () => { testButton().click(); });
  expect(stopped).toBe(1);
  expect(root.querySelector('[aria-label="Microphone level"]')).toBeNull();
});

it("shows what was heard when a recognizer runs on this device, and stops both when the page goes", async () => {
  const recStop = vi.fn();
  const d = deps({ recognizer: vi.fn(async () => ({ start: (cb: (t: string) => void) => { onText = cb; }, stop: recStop })) });
  act(() => render(h(MicTest, { deviceId: "", lang: "en-GB", deps: d }), root));
  await act(async () => { testButton().click(); });
  await settle();
  expect(root.textContent).toContain("nothing yet");
  await act(async () => { onText?.("Remind me to review Dusk contrast on Friday."); });
  expect(root.querySelector("[data-heard]")?.textContent).toBe("“Remind me to review Dusk contrast on Friday.”");
  act(() => render(null, root));
  expect(stopped).toBe(1);
  expect(recStop).toHaveBeenCalled();
});

it("says plainly when the microphone is refused, and opens nothing else", async () => {
  const d = deps({ openLevel: vi.fn(async () => { throw Object.assign(new Error("no"), { name: "NotAllowedError" }); }) });
  act(() => render(h(MicTest, { deviceId: "", lang: "en-US", deps: d }), root));
  await act(async () => { testButton().click(); });
  await settle();
  expect(root.querySelector('[role="alert"]')?.textContent).toBe(MIC_DENIED);
  expect(d.recognizer).not.toHaveBeenCalled();
});
