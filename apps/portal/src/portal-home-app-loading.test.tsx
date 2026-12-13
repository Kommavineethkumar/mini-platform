// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { Home } from "./sections/Home";

const fx = vi.hoisted(() => ({ apps: vi.fn(), go: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture-account", role: "member", isOperator: false,
  me: { user: { id: "member", name: "Ari" } },
  org: { id: "fixture-org", name: "Studio", workspaces: [{ id: "studio", name: "Studio team", role: "member", projects: [] }] },
  nav: { params: {} }, go: fx.go, nameOf: (id: string) => id,
}) }));
vi.mock("./portal", () => ({
  effectiveTemplate: fx.apps, effectivePolicy: async () => ({}), skills: async () => [],
  orgTasks: async () => [], snapshots: async () => [], people: async () => [], catalog: async () => [],
  withFreshPortalReads: (read: () => Promise<unknown>) => read(),
}));
vi.mock("./sections/CollaborationInbox", () => ({
  CollaborationInbox: ({ layout: Layout }: { layout: (props: { needs: () => null }) => ReturnType<typeof h> }) =>
    h(Layout, { needs: () => null }),
}));
vi.mock("./sections/AccessNotices", () => ({ AccessNotices: () => null }));
vi.mock("./sections/FederationSettings", () => ({ OutsideMail: () => null }));
vi.mock("./sections/Floor", () => ({ FloorOnHome: () => null }));
vi.mock("./sections/PolicyRead", () => ({ usePolicyReadSwitch: () => false }));

const root = document.createElement("div");
afterEach(() => { render(null, root); fx.apps.mockReset(); fx.go.mockReset(); });
const section = () => [...root.querySelectorAll("section")].find(el => el.querySelector("h3")?.textContent === "Apps for your workspace");

it.each([false, true])("distinguishes a held workspace-app check from a confirmed result (populated: %s)", async populated => {
  const result = populated ? [{ packageId: "example.app", name: "Example app", required: true }] : [];
  let resolve!: (rows: typeof result) => void;
  fx.apps.mockReturnValueOnce(new Promise<typeof result>(done => { resolve = done; }));
  await act(() => render(h(Home, {}), root));
  expect(fx.apps.mock.calls).toEqual([["fixture-org", "studio"]]);
  expect(section()?.querySelector('[role="status"]')?.textContent).toBe("Checking workspace apps…");
  expect(section()?.textContent).not.toContain("Example app");
  await act(async () => { resolve(result); });
  if (populated) {
    await vi.waitFor(() => expect(section()?.textContent).toContain("Example app"));
    expect(section()?.textContent).toContain("Required");
    expect(section()?.querySelector('[role="status"]')).toBeNull();
  } else {
    await vi.waitFor(() => expect(section()).toBeUndefined());
  }
  expect(fx.apps).toHaveBeenCalledTimes(1);
  expect(fx.go).not.toHaveBeenCalled();
});
