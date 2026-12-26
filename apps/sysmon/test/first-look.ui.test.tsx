// @vitest-environment happy-dom
// What a person who opens Diagnostics for the first time reads: round numbers on the axis, a time under every tick, and every
// row of the More menu with its picture.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { niceBytes, ticks } from "../src/core/chart";
import { bytes } from "../src/core/format";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import { fakeDeps, snapshot } from "./fixtures";

const MB = 1024 * 1024;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

it("ends a memory axis so that its labels are round in the unit they are written in", () => {
  const labels = (highest: number) => ticks(niceBytes(highest, 64 * MB)).map(bytes);
  expect(labels(10 * MB)).toEqual(["0 B", "20 MB", "40 MB", "60 MB", "80 MB"]);
  expect(labels(117 * MB)).toEqual(["0 B", "50 MB", "100 MB", "150 MB", "200 MB"]);
  expect(labels(350 * MB)).toEqual(["0 B", "100 MB", "200 MB", "300 MB", "400 MB"]);
  expect(labels(1.2 * 1024 * MB)).toEqual(["0 B", "512 MB", "1 GB", "1.5 GB", "2 GB"]);
  for (const v of [1, 1000, 1001, 64 * MB, 999 * MB, 1001 * MB, 1023.9 * MB, 9 * 1024 * MB]) expect(niceBytes(v)).toBeGreaterThanOrEqual(v);
});

it("says how long ago each time on the axis was, never just now between two of them", async () => {
  const f = fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 4000 }), snapshot({ t: 8000 })]);
  const live = new Live(f.deps);
  await live.start(); await f.fire(2000); await f.fire(2000);
  await act(() => { render(<App mode="diagnostics" live={live} actions={{ copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn() }} appVersion="1" openDiagnostics={() => {}} />, host); });
  const times = [...host.querySelectorAll("section[aria-label=Processor] text.axis:not(.y)")].map((e) => e.textContent);
  expect(times).toEqual(["7 s ago", "4 s ago", "now"]);
  await act(() => { (host.querySelector('button[aria-label="More"]') as HTMLElement).click(); });
  const rows = [...document.querySelectorAll("[role=menuitem]")];
  expect(rows.length).toBeGreaterThan(3);
  for (const r of rows) expect(r.querySelector("svg"), r.textContent ?? "").not.toBeNull();
});
