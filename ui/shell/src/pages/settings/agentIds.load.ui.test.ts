// @vitest-environment happy-dom
// Settings › MCP servers › Agent IDs (Labs, `labs.agentids`): what the group shows while it loads, when the load fails,
// and that it follows a switch changed somewhere else.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { AgentIds } from "./AgentIds";
import type { AgentIdsStatus } from "./agentIdsModel";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, agentIds: vi.fn() } };
});

const STATUS: AgentIdsStatus = {
  enabled: true, issuer: "https://ids.example.com/mini", ttlSeconds: 45, recent: [], kid: "cur", graceSeconds: 86_400,
  jwks: { keys: [] }, jwksUrl: "https://ids.example.com/mini/jwks.json",
};

let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const group = () => root.querySelector('[data-setting="agent-ids"]');
const mount = () => act(() => render(h(AgentIds, { wagServers: 1, toast: vi.fn() }), root));

beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vi.mocked(api.agentIds).mockReset();
});
afterEach(() => { render(null, root); document.body.innerHTML = ""; });

describe("Agent IDs while it has no answer", () => {
  it("shows the group as loading, then the settings", async () => {
    let answer: (s: AgentIdsStatus) => void = () => {};
    vi.mocked(api.agentIds).mockReturnValue(new Promise((r) => { answer = r; }));
    mount();
    expect(group()?.textContent).toContain("Agent IDs");
    expect(root.textContent).not.toContain("Issuer address");
    await act(async () => { answer(STATUS); });
    await flush();
    expect(root.textContent).toContain("Issuer address");
  });

  it("says the load failed and loads again on Try again", async () => {
    vi.mocked(api.agentIds).mockRejectedValueOnce(new Error("boom"));
    mount();
    await flush();
    expect(group()?.textContent).toContain("Mini cannot load Agent IDs");
    vi.mocked(api.agentIds).mockResolvedValue(STATUS);
    const again = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Try again");
    expect(again).toBeDefined();
    await act(async () => { again?.click(); });
    await flush();
    expect(root.textContent).toContain("Issuer address");
    expect(root.textContent).not.toContain("Mini cannot load Agent IDs");
  });

  it("shows nothing when the host says the lab is off, and follows the switch when it changes", async () => {
    vi.mocked(api.agentIds).mockResolvedValue({ ...STATUS, enabled: false });
    mount();
    await flush();
    expect(group()).toBeNull();
    vi.mocked(api.agentIds).mockResolvedValue(STATUS);
    await act(async () => { for (const tap of eventTaps) tap({ type: "settings.changed", keys: ["labs.agentids"] } as never); });
    await flush();
    expect(root.textContent).toContain("Issuer address");
  });
});
