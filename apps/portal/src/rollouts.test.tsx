// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, type Session } from "./session";
import { Rollouts, availableActions } from "./sections/Rollouts";
import { clearPortalGetCache, type Rollout } from "./portal";

const world = vi.hoisted(() => ({ calls: [] as unknown[][], rows: [] as Rollout[] }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: async (...args: unknown[]) => { world.calls.push(args); if (args[1] === "GET" && typeof args[2] === "string" && args[2].endsWith("/rollouts")) return { rollouts: world.rows }; return {}; } } } }));
const sample: Rollout = { id: "r", subject: { kind: "app", id: "app" }, fromVersion: "1.0.0", toVersion: "2.0.0", stage: "pilot", pilots: [], readyToPromote: false, waitingOn: ["ws"], history: [] };
const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); clearPortalGetCache("account"); world.calls.length = 0; world.rows = []; });

describe("rollouts", () => {
  it("offers only valid stage transitions and gates promotion", () => {
    expect(availableActions(sample)).toEqual(["pause", "stop", "rollback"]);
    expect(availableActions({ ...sample, readyToPromote: true })).toEqual(["promote", "pause", "stop", "rollback"]);
    expect(availableActions({ ...sample, stage: "paused" })).toEqual(["resume", "stop", "rollback"]);
    expect(availableActions({ ...sample, stage: "stopped", fromVersion: null })).toEqual([]);
    expect(availableActions({ ...sample, stage: "rolledBack" })).toEqual([]);
  });
  it("uses encoded API paths and sends exact payloads", async () => {
    const api = await import("./portal"); api.setAccount("account");
    await api.rollouts("org/one");
    await api.createRollout("org/one", { subject: { kind: "app", id: "app" }, toVersion: "2.0.0", pilotWorkspaces: ["ws"] });
    await api.reportRolloutCheck("r/1", { workspaceId: "ws", ok: false, note: "broken" });
    await api.changeRolloutStage("r/1", "pause");
    expect(world.calls).toEqual([
      ["account", "GET", "/orgs/org%2Fone/rollouts", undefined],
      ["account", "POST", "/orgs/org%2Fone/rollouts", { subject: { kind: "app", id: "app" }, toVersion: "2.0.0", pilotWorkspaces: ["ws"] }],
      ["account", "POST", "/rollouts/r%2F1/checks", { workspaceId: "ws", ok: false, note: "broken" }],
      ["account", "POST", "/rollouts/r%2F1/pause", {}],
    ]);
  });
  it("shows the empty state to a pilot without management controls", async () => {
    const api = await import("./portal"); api.setAccount("account");
    const session = { org: { id: "org/one", name: "Org" }, role: "member", isOperator: false } as Session;
    document.body.append(root);
    act(() => render(h(SessionProvider, { session }, h(Rollouts, {})), root));
    await vi.waitFor(() => expect(root.textContent).toContain("No visible rollouts"));
    expect(root.textContent).not.toContain("Start a rollout");
  });
});

it("keeps an immediate opposing pilot report from overriding the first click", async () => {
  const api = await import("./portal"); api.setAccount("account");
  world.rows = [{ ...sample, pilots: [{ workspaceId: "ws", name: "Pilot", check: null }] }];
  const session = { org: { id: "org/one", name: "Org" }, role: "member", isOperator: false } as Session;
  document.body.append(root);
  await act(() => render(h(SessionProvider, { session }, h(Rollouts, {})), root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  await vi.waitFor(() => expect(button("Report pass")).toBeTruthy());
  await act(() => { button("Report pass")?.click(); button("Report failure")?.click(); });
  expect(world.calls.filter(([, method]) => method === "POST")).toEqual([
    ["account", "POST", "/rollouts/r/checks", { workspaceId: "ws", ok: true }],
  ]);
  await vi.waitFor(() => expect(button("Report failure")?.disabled).toBe(false));
  await act(() => { button("Report failure")?.click(); });
  expect(world.calls.filter(([, method]) => method === "POST")).toEqual([
    ["account", "POST", "/rollouts/r/checks", { workspaceId: "ws", ok: true }],
    ["account", "POST", "/rollouts/r/checks", { workspaceId: "ws", ok: false }],
  ]);
});

it("waits for a finished pilot report note before sending the reviewed outcome", async () => {
  const api = await import("./portal"); api.setAccount("rollout-note-fixture");
  world.rows = [{ ...sample, pilots: [{ workspaceId: "ws", name: "Pilot", check: null }] }];
  const session = { org: { id: "org/one", name: "Org" }, role: "member", isOperator: false } as Session;
  document.body.append(root);
  try {
    await act(() => render(h(SessionProvider, { session }, h(Rollouts, {})), root));
    await vi.waitFor(() => expect(root.querySelector("textarea")).toBeTruthy());
    const note = root.querySelector("textarea");
    const report = [...root.querySelectorAll("button")].find(b => b.textContent === "Report pass");
    if (!note || !report) throw new Error("Missing report fixture controls");
    await act(() => {
      note.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      note.value = "確";
      note.dispatchEvent(new Event("input", { bubbles: true }));
      report.click();
    });
    expect(world.calls.filter(([, method]) => method === "POST")).toEqual([]);
    await act(() => {
      note.value = "確認済み";
      note.dispatchEvent(new Event("compositionend", { bubbles: true }));
      report.click();
      report.click();
    });
    expect(world.calls.filter(([, method]) => method === "POST")).toEqual([
      ["rollout-note-fixture", "POST", "/rollouts/r/checks", { workspaceId: "ws", ok: true, note: "確認済み" }],
    ]);
  } finally {
    api.clearPortalGetCache("rollout-note-fixture");
    api.setAccount("");
  }
});
