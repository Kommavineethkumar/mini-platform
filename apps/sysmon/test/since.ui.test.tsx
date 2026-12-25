// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Live } from "../src/live";
import { App } from "../src/ui/App";
import { fakeDeps, settle, snapshot } from "./fixtures";

const MB = 1024 * 1024, NOON = new Date(2026, 11, 24, 12, 0).getTime();
const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const line = () => host.querySelector("section[aria-label='Memory right now'] .sm-since");
const count = () => [...(line()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Count from now");

/** The fixture, with this much in web pages. */
const pages = (n: number, mb: number) => {
  const s = snapshot({ t: NOON + n * 60_000 });
  const was = s.groups.find((g) => g.id === "webview")?.rssBytes ?? 0;
  return { ...s, groups: s.groups.map((g) => (g.id === "webview" ? { ...g, rssBytes: mb * MB } : g)), totals: { ...s.totals, rssBytes: s.totals.rssBytes - was + mb * MB } };
};

it("says what closing something gave back, and counts again from now when asked", async () => {
  const f = fakeDeps([pages(0, 180), pages(1, 60), pages(2, 60), pages(3, 400)]);
  const live = new Live(f.deps);
  await live.start();
  await act(() => { render(<App mode="diagnostics" live={live} actions={{ copy: vi.fn(async () => true), openCacheFolder: vi.fn(async () => {}), clearCaches: vi.fn() }} appVersion="1" openDiagnostics={() => {}} />, host); });
  expect(line()?.textContent).toContain("then look here again to see how much memory it gave back.");
  await act(async () => { await f.fire(2000); await settle(); });
  expect(line()?.textContent).toContain("120 MB less than at 12:00 PM, mostly Web pages.");
  const press = count();
  press?.focus();
  await act(() => { press?.click(); });
  expect(line()?.textContent).toContain("Counting since 12:01:00 PM.");
  expect(document.activeElement).toBe(count());
  await act(async () => { await f.fire(2000); await settle(); });
  expect(line()?.textContent).toContain("Counting since 12:01:00 PM.");
  await act(async () => { await f.fire(2000); await settle(); });
  expect(line()?.textContent).toContain("340 MB more than at 12:01 PM, mostly Web pages.");
  // Nothing here is read out with every reading: only the press speaks.
  expect(line()?.querySelector("[role=status]")?.textContent).toBe("Counting from now.");
});
