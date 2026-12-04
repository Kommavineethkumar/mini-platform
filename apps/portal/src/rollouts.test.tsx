// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, type Session } from "./session";
import { Rollouts, availableActions } from "./sections/Rollouts";
import type { Rollout } from "./portal";

const world = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: async (...args: unknown[]) => { world.calls.push(args); if (args[2] === "/orgs/org%2Fone/rollouts") return { rollouts: [] }; return {}; } } } }));
const sample: Rollout = { id: "r", subject: { kind: "app", id: "app" }, fromVersion: "1.0.0", toVersion: "2.0.0", stage: "pilot", pilots: [], readyToPromote: false, waitingOn: ["ws"], history: [] };
const root = document.createElement("div");
afterEach(() => { render(null, root); root.remove(); world.calls.length = 0; });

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
