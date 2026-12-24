// @vitest-environment happy-dom
// Where Home puts "In your other organisations", and that it says it is ready only once its own reads are done.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ tasks: vi.fn(), ready: [] as boolean[] }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { kv: { get: async () => undefined, set: async () => undefined } } }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", isOperator: false, me: { user: { id: "me", name: "Ari" }, orgs: [] },
  org: { id: "acme", name: "Acme", workspaces: [] }, nav: { params: {} }, go: () => {}, nameOf: (id: string) => id,
}) }));
vi.mock("./portal", () => ({
  effectiveTemplate: async () => [], effectivePolicy: async () => ({}), skills: async () => [], orgTasks: fx.tasks,
  snapshots: async () => [], people: async () => [], catalog: async () => [], projects: async () => [],
}));
vi.mock("./sections/CollaborationInbox", () => ({
  CollaborationInbox: ({ layout: Layout }: { layout: (props: { needs: () => unknown }) => ReturnType<typeof h> }) => h(Layout, { needs: () => h("section", {}, h("h3", {}, "Needs you")) }),
}));
vi.mock("./sections/Elsewhere", () => ({ Elsewhere: ({ ready }: { ready: boolean }) => { fx.ready.push(ready); return h("section", {}, h("h3", {}, "In your other organisations")); } }));
vi.mock("./sections/AccessNotices", () => ({ AccessNotices: () => null }));
vi.mock("./sections/FederationSettings", () => ({ OutsideMail: () => null }));
vi.mock("./sections/Floor", () => ({ FloorOnHome: () => null }));
vi.mock("./sections/PolicyRead", () => ({ usePolicyReadSwitch: () => false }));
const { Home } = await import("./sections/Home");

const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
afterEach(() => { render(null, root); vi.clearAllMocks(); });

it("comes right under Needs you, after Home's own reads", async () => {
  let done: (tasks: unknown[]) => void = () => {};
  fx.tasks.mockReturnValue(new Promise((r) => { done = r; }));
  await act(async () => { render(h(Home, {}), root); });
  await settle();
  expect([...root.querySelectorAll("h3")].slice(0, 3).map((e) => e.textContent)).toEqual(["Needs you", "In your other organisations", "Your work"]);
  expect(fx.ready.length).toBeGreaterThan(0);
  expect(fx.ready).not.toContain(true);
  done([]);
  await settle();
  expect(fx.ready.at(-1)).toBe(true);
});
