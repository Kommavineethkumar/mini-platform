// @vitest-environment happy-dom
// BLD-18: per-workspace "Works" pills and the gate card ("2 of 2 pilots report it works · Pilots passed"), read from the pilot checks
// the rollout already carries. Nothing new is asked of the Portal.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PILOT_PILL, pilotGate, pilotState } from "./pilotGate";
import { setAccount } from "./portal";
import { Catalog } from "./sections/Catalog";

const fx = vi.hoisted(() => ({ request: vi.fn(), ok: [false, false] as (boolean | null)[], ready: false }));
vi.mock("./session", () => ({ useSession: () => ({ account: "fixture", org: { id: "org-1" }, role: "approver", isAdmin: false, nav: { params: { tab: "rollouts" } } }) }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { get context() { return { workspace: undefined }; }, kv: { get: async () => undefined },
  portal: { request: fx.request }, on: () => () => {} } }));

const check = (ok: boolean | null) => (ok === null ? null : { ok, note: null, at: 1 });

describe("the gate (pure)", () => {
  it("counts the pilots that report it works and opens only when all do", () => {
    const p = (ok: boolean | null) => ({ workspaceId: String(ok), check: check(ok) });
    expect(pilotGate([p(true), p(true)])).toMatchObject({ works: 2, total: 2, open: true, line: "2 of 2 pilots report it works", title: "Pilots passed" });
    expect(pilotGate([p(true), p(null)])).toMatchObject({ works: 1, open: false, title: "Waiting for pilots" });
    expect(pilotGate([p(true), p(false)]).open).toBe(false);
    expect(pilotGate([p(true)]).line).toBe("1 of 1 pilot reports it works");
    expect(pilotGate([])).toMatchObject({ open: false, line: "No pilot workspaces" });
    expect([p(true), p(false), p(null)].map(pilotState)).toEqual(["works", "fails", "waiting"]);
    expect(PILOT_PILL.works.text).toBe("✓ Works");
  });
});

describe("Staged rollouts", () => {
  const root = document.createElement("div");
  beforeEach(() => {
    setAccount("fixture"); fx.ok = [false, null]; fx.ready = false;
    fx.request.mockReset().mockImplementation(async (_a: string, method: string, url: string) => {
      if (method !== "GET") throw new Error("Unexpected fixture mutation");
      if (url !== "/orgs/org-1/rollouts") return { listings: [] };
      return { rollouts: [{ id: "pilot-1", subject: { kind: "app", id: "fixture.buddy" }, stage: "pilot", toVersion: "1.0.0", readyToPromote: fx.ready,
        pilots: [{ workspaceId: "platform", name: "Platform", check: check(fx.ok[0] ?? null) }, { workspaceId: "product", name: "Product", check: check(fx.ok[1] ?? null) }] }] };
    });
  });
  afterEach(() => { render(null, root); setAccount(""); });

  it("shows a Works pill per pilot and the gate card, closed until every pilot works", async () => {
    await act(async () => { render(h(Catalog, {}), root); });
    await vi.waitFor(() => expect(root.textContent).toContain("fixture.buddy"));
    const gate = () => root.querySelector("[data-testid=pilot-gate]")?.textContent ?? "";
    expect(gate()).toContain("0 of 2 pilots report it works");
    expect(gate()).toContain("Waiting for pilots");
    expect(root.textContent).toContain("Reports a problem");
    expect(root.textContent).toContain("Not reported yet");
    fx.ok = [true, true]; fx.ready = true;
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(gate()).toContain("2 of 2 pilots report it works"));
    expect(gate()).toContain("Pilots passed");
    expect(gate()).not.toContain("not cleared");
    expect([...(root.textContent ?? "").matchAll(/✓ Works/g)]).toHaveLength(2);
    expect(fx.request.mock.calls.every((c) => c[1] === "GET")).toBe(true);
  });

  it("an open gate says when the Portal has not cleared promotion yet", async () => {
    fx.ok = [true, true]; fx.ready = false;
    await act(async () => { render(h(Catalog, {}), root); });
    await vi.waitFor(() => expect(root.querySelector("[data-testid=pilot-gate]")?.textContent).toContain("Pilots passed"));
    expect(root.querySelector("[data-testid=pilot-gate]")?.textContent).toContain("Portal has not cleared promotion yet.");
  });
});
