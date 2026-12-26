// @vitest-environment happy-dom
// AGT-56: Activity's Who filter names Mini's agent and each external agent, and a link can open it on one agent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent } from "@mini/types";
import { api } from "../../api/client";
import { ActivityPage } from "../activity";
import type { PageProps } from "../common/shell";
import { invalidateLoadCache } from "../common/hooks";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };

const ev = (id: string, summary: string, actor: ActivityEvent["actor"]): ActivityEvent => ({ id, at: Date.now() - 60_000, actor, kind: "action.invoke", action: "notes.list.v1", summary, result: "ok", detail: {} });
const EVENTS = [
  ev("1", "Agent listed notes", { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }),
  ev("2", "Claude Code created a note", { kind: "external", agentId: "ag_cc", name: "Claude Code" }),
  ev("3", "Cursor read a file", { kind: "external", agentId: "ag_cu", name: "Cursor" }),
  ev("4", "You moved a tab", { kind: "user" }),
];

const mount = async (params: Record<string, unknown> = {}) => {
  vi.spyOn(api, "activity").mockResolvedValue(EVENTS);
  vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
  vi.spyOn(api, "agents").mockResolvedValue([{ id: "ag_new", name: "Codex", kind: "codex", status: "active", createdAt: 1 }]);
  const props = { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params } as unknown as PageProps;
  act(() => { render(h(ActivityPage, props), root); });
  await settle();
};
const who = () => root.querySelector('select[aria-label="Who"]') as HTMLSelectElement;
const shown = () => [...root.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
const pick = async (value: string) => { act(() => { const s = who(); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };

describe("Activity's Who filter, per agent (AGT-56)", () => {
  it("offers Mini's agent and each external agent by name, from the log and the connected list", async () => {
    await mount();
    expect([...who().options].map((o) => o.textContent)).toEqual(["Anyone", "You", "Mini's agent", "Claude Code", "Codex", "Cursor", "Apps", "Mini"]);
    expect(shown()).toHaveLength(4);
  });

  it("names every filter for assistive tech", async () => {
    await mount();
    expect([...root.querySelectorAll("select")].map((s) => s.getAttribute("aria-label"))).toEqual(["Who", "App", "What happened", "Time range"]);
  });

  it("Mini's agent leaves out the external agents, and one agent shows only its own calls", async () => {
    await mount();
    await pick("mini-agent");
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toContain("Agent listed notes");
    await pick("ext:ag_cc");
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toContain("Claude Code created a note");
  });

  it("opens on one agent from a link (Settings › Agent › Connected agents)", async () => {
    await mount({ who: "ext:ag_cu" });
    expect(who().value).toBe("ext:ag_cu");
    expect(shown()).toHaveLength(1);
    expect(shown()[0]).toContain("Cursor read a file");
  });
});

describe("Activity's quiet head", () => {
  const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
  it("says how long Mini keeps events in the line under the title and names the export plainly", async () => {
    await mount();
    expect(root.textContent).toContain("Mini keeps 90 days.");
    expect(root.textContent).not.toContain("Kept 90 days");
    const exp = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Export list");
    expect(exp?.getAttribute("title")).toBe("Save the events shown as a file");
    expect(root.querySelectorAll(".card").length).toBeGreaterThan(0);
  });

  it("leaves the summary cards out while the log is empty", async () => {
    invalidateLoadCache("activity:");
    vi.spyOn(api, "activity").mockResolvedValue([]);
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
    vi.spyOn(api, "agents").mockResolvedValue([]);
    const props = { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: {} } as unknown as PageProps;
    act(() => { render(h(ActivityPage, props), root); });
    await settle();
    expect(root.textContent).not.toContain("Busiest weekday");
    expect(root.textContent).not.toContain("No busy weekday yet");
    expect(buttons()).toContain("Export list");
  });
});
