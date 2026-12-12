// @vitest-environment happy-dom
// Replay (Agent labs): Capital opened by Replay's Show in Capital shows the take-back on the hour, on the right page,
// and changes nothing. Hide takes it away.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const AT = "2026-12-12T10:00:00.000Z";
const HOUR = { id: "h_1", intention: "Write the Q3 summary", date: "2026-12-12", startTime: "14:00", category: "Learning", workMode: "agent", expectedOutput: "", status: "planned", createdAt: AT, updatedAt: AT };
const ITEM = { id: "b_1", title: "Read the paper", category: "Learning", energy: "Low", minutes: 30, expectedOutput: "", status: "open", createdAt: AT, updatedAt: AT };
const mocks = vi.hoisted(() => ({ params: {} as unknown, calls: [] as string[], command: undefined as ((e: { name: string; args: unknown }) => void) | undefined }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "w" },
    view: { get params() { return mocks.params; } },
    on: (name: string, f: (e: { name: string; args: unknown }) => void) => { if (name === "command") mocks.command = f; return () => {}; },
    ui: { setTitle: () => {} },
    call: async (name: string) => {
      mocks.calls.push(name);
      return { hours: [HOUR], backlog: [ITEM], tasks: [] };
    },
  },
}));
import { App } from "../src/App";

const host = document.createElement("div"); document.body.append(host);
async function mount() { await act(async () => { render(<App />, host); }); await act(async () => { await Promise.resolve(); }); }
const panel = () => host.querySelector<HTMLElement>("[data-testid='capital-rewind-look']");
const current = () => host.querySelector("nav button[aria-current]")?.textContent;
afterEach(() => { render(null, host); mocks.params = {}; mocks.calls.length = 0; mocks.command = undefined; });

describe("Capital: a Replay take-back shown on the record", () => {
  it("shows the hour going off the plan on Today, reads only, and Hide takes it away", async () => {
    mocks.params = { rewindLook: { record: "hour", kind: "remove", id: "h_1", expectedUpdatedAt: AT, workspace: "w", step: "Plan an hour", turn: 2 } };
    await mount();
    expect(current()).toBe("Today");
    expect(panel()?.querySelector(".rewind-look-title")?.textContent).toBe("Taking back “Plan an hour” from turn 2 of the chat");
    expect(panel()?.querySelector("[role='status']")?.textContent).toBe("It would take “Write the Q3 summary” at 14:00 on 2026-12-12 off the plan.");
    expect([...(panel()?.querySelectorAll(".rewind-look-gone .rewind-look-strike") ?? [])].map((s) => s.textContent)).toContain("Write the Q3 summary");
    // Only lists were read.
    expect(mocks.calls.every((c) => c.endsWith(".list.v1"))).toBe(true);
    const hide = [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Hide");
    await act(async () => { hide?.click(); });
    expect(panel()).toBeNull();
  });

  it("opens on the backlog for an item asked for later, and shows nothing for another workspace or a malformed ask", async () => {
    await mount();
    expect(panel()).toBeNull();
    await act(async () => { mocks.command?.({ name: "view.params", args: { rewindLook: { record: "item", kind: "restore", id: "b_1", row: { ...ITEM, minutes: 60 }, expectedUpdatedAt: AT, workspace: "w", step: "Make it longer", turn: 3 } } }); });
    expect(current()).toBe("Backlog");
    expect(panel()?.querySelector("[role='status']")?.textContent).toBe("It would put “Read the paper” back as it was: 1 field changes.");
    const changed = panel()?.querySelector(".rewind-look-changed");
    expect(changed?.querySelector(".rewind-look-strike")?.textContent).toBe("30");
    expect(changed?.querySelector(".rewind-look-new")?.textContent).toBe("Changes back60");
    await act(async () => { mocks.command?.({ name: "view.params", args: { rewindLook: { record: "item", kind: "remove", id: "b_1", expectedUpdatedAt: AT, workspace: "elsewhere", step: "Add it", turn: 1 } } }); });
    expect(panel()?.querySelector("[role='status']")?.textContent).toBe("Nothing is shown: That change was made in another workspace, so nothing is shown here.");
    expect(panel()?.querySelector(".rewind-look-fields")).toBeNull();
    // A malformed ask leaves what is shown as it is and draws nothing new.
    await act(async () => { mocks.command?.({ name: "view.params", args: { rewindLook: { record: "item", kind: "remove", id: "b_1" } } }); });
    expect(panel()?.querySelector(".rewind-look-title")?.textContent).toBe("Taking back “Add it” from turn 1 of the chat");
  });
});
