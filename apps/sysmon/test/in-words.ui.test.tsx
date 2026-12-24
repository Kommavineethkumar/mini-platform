// @vitest-environment happy-dom
// The numbers say what they are of this computer, and the small status says in words how Mini is doing.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App, type Mode } from "../src/ui/App";
import { fakeDeps, snapshot } from "./fixtures";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const show = async (snap = snapshot(), mode: Mode = "diagnostics") => {
  const live = new Live(fakeDeps([snap]).deps);
  await live.start();
  await act(() => { render(<App mode={mode} live={live} actions={{ copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn() }} appVersion="1" openDiagnostics={() => {}} />, host); });
};
const tile = (label: string) => [...host.querySelectorAll(".tile")].find((t) => t.querySelector(".tile-l")?.textContent === label);

it("says what the numbers are of this computer", async () => {
  await show();
  expect(tile("Processor")?.textContent).toContain("2% of this computer"); // 12.4% of one of 8 cores
  expect(tile("Memory")?.textContent).toContain("4% of 16 GB");
  expect(tile("Health")?.textContent).toContain("answers right away");
  const slow = snapshot();
  await show({ ...slow, health: { ...slow.health, eventLoopLagMs: 140.4 } });
  expect(tile("Health")?.textContent).toContain("takes 140 ms to answer");
});

it("the small status leads with how Mini is doing", async () => {
  await show(snapshot(), "compact");
  expect(host.querySelector(".c-answer")?.textContent).toBe("Running smoothly");
  const busy = snapshot();
  await show({ ...busy, totals: { ...busy.totals, cpu: 95 } }, "compact");
  expect(host.querySelector(".c-answer")?.textContent).toBe("Busy. The processor is working hard.");
});
