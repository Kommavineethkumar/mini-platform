// @vitest-environment happy-dom
// Settings › Agent › Access: under the choice of what the agent may do, what the organisation in front holds it to whatever is chosen.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { contexts } from "../../state/store";
import { AgentAccess } from "./AgentAccess";

vi.mock("./AgentApps", () => ({ AgentApps: () => null }));
vi.mock("./TrustLedger", () => ({ TrustLedger: () => null }));

let root: HTMLElement;
const tree = (active: object) => ({ active, local: [{ id: "local:ws", name: "Mine" }], accounts: [{ id: "a", status: "connected", portalUrl: "https://x.test", user: { id: "u", name: "Sam", email: "s@x.test" },
  orgs: [{ id: "a/o", name: "Studio", role: "member", workspaces: [{ id: "a/w", name: "Planning", role: "member", projects: [] }] }] }] }) as never;
const mount = async (active: object) => {
  contexts.value = tree(active);
  vi.spyOn(api, "contexts").mockResolvedValue(tree(active));
  await act(async () => render(h(AgentAccess, { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
const note = () => root.querySelector("[data-agent-limits]")?.textContent;

beforeEach(() => {
  vi.spyOn(api, "rules").mockResolvedValue([]);
  vi.spyOn(api, "coreSettings").mockResolvedValue({ "agent.mode": "full" } as never);
  vi.spyOn(api, "policyIn").mockResolvedValue({ org: "a/o", role: "member", policy: { agent: { allowFull: false } } } as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); contexts.value = null; vi.restoreAllMocks(); });

it("says that the organisation holds the agent to asking first, whatever is chosen", async () => {
  await mount({ account: "a", org: "a/o", workspace: "a/w" });
  await vi.waitFor(() => expect(note()).toContain("Studio decides this too: The agent asks before it changes anything."));
  expect(root.textContent).toContain("What it may do on its own");
});

it("says nothing in a workspace of your own", async () => {
  await mount({ workspace: "local:ws" });
  expect(root.textContent).toContain("What it may do on its own");
  expect(note()).toBeUndefined();
  expect(api.policyIn).not.toHaveBeenCalled();
});
