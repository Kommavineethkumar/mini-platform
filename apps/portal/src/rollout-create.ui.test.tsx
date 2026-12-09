// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { Rollouts } from "./sections/Rollouts";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ account: "fixture", org: { id: "org" }, role: "approver", isOperator: false }) }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request } } }));

it("starts one synthetic pilot using the current version and checked workspaces", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount("fixture");
  request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { rollout: { id: "synthetic" } };
    if (path.endsWith("/workspaces")) return { workspaces: [{ id: "one", name: "One" }, { id: "two", name: "Two" }, { id: "three", name: "Three" }] };
    return { rollouts: [] };
  });
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const type = (field: HTMLInputElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(<Rollouts />, root));
    await act(() => button("Start a rollout").click());
    await vi.waitFor(() => expect(root.querySelectorAll("input[type=checkbox]")).toHaveLength(3));
    const [one, two, three] = root.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    const [pkg, version] = root.querySelectorAll<HTMLInputElement>("input.inp");
    if (!one || !two || !three || !pkg || !version) throw new Error("Missing rollout controls");
    await act(() => { type(pkg, "fixture.app"); type(version, "1.0.0"); one.click(); });
    const start = button("Start pilot");
    await act(() => { one.click(); two.click(); three.click(); type(version, "2.0.0"); start.click(); start.click(); });
    await vi.waitFor(() => expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["fixture", "POST", "/orgs/org/rollouts", { subject: { kind: "app", id: "fixture.app" }, toVersion: "2.0.0", pilotWorkspaces: ["two", "three"] }],
    ]));
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});
