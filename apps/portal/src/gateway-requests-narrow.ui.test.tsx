// @vitest-environment happy-dom
// AI budgets in a narrow pane: who spent what and what was decided stay beside each other, the rest goes under the first column.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { GatewayRequests } from "./sections/GatewayRequests";

const world = vi.hoisted(() => ({ width: 380 }));
const request = { at: 1, updatedAt: 1, scope: null, model: "fable", providerKind: "x", workspaceId: "w", workspaceName: "Design", runId: null, clientRequestId: null, inputTokens: 1, outputTokens: 1, heldMicros: 0, estimated: false, nextStep: null, user: { id: "u", name: "Ada" } };
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), useWidth: () => [() => {}, world.width] }));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", me: { user: { id: "me" } } }) }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), gatewayRequests: async () => ({
  canSeeEveryone: true, month: "2026-12", byMember: [{ user: { id: "u", name: "Ada" }, spentMicros: 2_000_000, inputTokens: 10, outputTokens: 20, requests: 3 }],
  requests: [{ ...request, id: "r1", state: "allowed", reason: null, costMicros: 1_000_000 }, { ...request, id: "r2", state: "declined", reason: "budget_exceeded", costMicros: 0, nextStep: "Ask an admin for more." }],
}) }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); });
const table = (label: string) => root.querySelector(`table[aria-label="${label}"]`);
const heads = (label: string) => [...(table(label)?.querySelectorAll("th") ?? [])].map((t) => t.textContent);
const show = async (width: number) => {
  world.width = width;
  await act(async () => { render(<GatewayRequests org="o" />, root); });
  await vi.waitFor(() => expect(table("AI model requests")).not.toBeNull());
};

it("keeps the amount and the decision in sight and says the rest under them", async () => {
  await show(380);
  expect(heads("Budget used by person")).toEqual(["Member", "Spent"]);
  expect(heads("AI model requests")).toEqual(["When", "Decision"]);
  const [allowed, declined] = [...(table("AI model requests")?.querySelectorAll("tbody tr") ?? [])].map((r) => r.textContent ?? "");
  for (const words of ["Ada", "Within budget", "fable · Design", "Cost"]) expect(allowed).toContain(words);
  expect(declined).toContain("Ask an admin for more.");
  // A declined request cost nothing: no line is spent on a dash.
  expect(declined).not.toContain("Cost");
});

it("keeps every column in a wide pane", async () => {
  await show(1100);
  expect(heads("Budget used by person")).toHaveLength(4);
  expect(heads("AI model requests")).toEqual(["When", "Member", "Decision", "Why / next step", "Model / workspace", "Cost"]);
});
