// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { GatewayRequests } from "./sections/GatewayRequests";

const state = vi.hoisted(() => ({ account: "previous", load: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ account: state.account, me: { user: { id: "fixture" } } }) }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), gatewayRequests: state.load }));

it("stops displaying a previous account’s Gateway requests before the current read finishes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const personal = { canSeeEveryone: false, month: "2026-12", byMember: [], requests: [] };
  let finish!: (value: typeof personal) => void;
  const query = new Promise<typeof personal>(resolve => { finish = resolve; });
  state.load.mockResolvedValueOnce({ ...personal, canSeeEveryone: true })
    .mockReturnValueOnce(query);
  const show = () => act(() => render(h(GatewayRequests, { org: "fixture" }), root));
  try {
    await show();
    await vi.waitFor(() => expect(root.textContent).toContain("Who used the budget"));
    state.account = "current";
    await show();
    expect(state.load).toHaveBeenLastCalledWith("fixture", {}, "current");
    expect(root.textContent).not.toContain("Who used the budget");
    expect(root.querySelector('[aria-label="Loading"]')).not.toBeNull();
    await act(async () => { finish(personal); await query; });
    await vi.waitFor(() => expect(root.textContent).toContain("Your model requests"));
    expect(root.textContent).not.toContain("Who used the budget");
  } finally {
    await act(() => render(null, root));
    root.remove();
    state.account = "previous";
    state.load.mockReset();
  }
});
