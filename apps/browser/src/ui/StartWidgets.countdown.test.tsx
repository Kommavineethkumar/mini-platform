// @vitest-environment happy-dom
// A Dashboard widget on the new tab page that says a time left says it as it is now, at every level the audience allows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const MIN = 60_000;
let level: "full" | "glance" = "full";
const data = () => ({ kind: "progress", subtitle: "25 min left", glance: { text: "25 min left" }, progress: { value: 0, max: 25, label: "25 min left" }, endsAt: Date.now() + 12 * MIN - 5000 });
vi.mock("../state", () => ({ settings: signal({ startWidgets: true }) }));
vi.mock("./StartClosed", () => ({ StartClosed: () => null }));
vi.mock("./StartProject", () => ({ StartProject: () => null }));
vi.mock("./StartSlash", () => ({ StartSlash: () => null }));
vi.mock("../mini", () => ({
  mini: {
    call: async () => ({ widgets: [{ id: "f", title: "Focus", data: data(), at: Date.now() }] }),
    on: () => () => {}, context: { workspace: "w1" }, audience: {}, ui: {},
    redactWidget: (d: { glance: unknown }) => (level === "glance" ? { level, glance: d.glance, interactive: false } : { level, data: d, interactive: false }),
  },
}));
const { StartWidgets } = await import("./StartWidgets");
const { resetStartWidgets } = await import("../startWidgets");

let root: HTMLElement;
beforeEach(() => { vi.useFakeTimers(); resetStartWidgets(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

it.each(["full", "glance"] as const)("counts down on the open page (%s)", async (as) => {
  level = as;
  await act(() => { render(<StartWidgets privateTab={false} />, root); });
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
  expect(root.textContent).toContain("12 min left");
  expect(root.textContent).not.toContain("25 min left");
  await act(async () => { await vi.advanceTimersByTimeAsync(3 * MIN); });
  expect(root.textContent).toContain("9 min left");
});
