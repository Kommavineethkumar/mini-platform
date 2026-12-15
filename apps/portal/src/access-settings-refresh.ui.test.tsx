// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AccessSettings } from "./sections/AccessSettings";
import { setAccount } from "./portal";

const { read, write } = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ account: "refresh-fixture", me: { user: { id: "u1" } }, org: { id: "org" }, go: () => {} }) }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), orgAccess: read, putOrgAccess: write }));

it("keeps an unsaved domain when the saved access policy is unchanged on refresh", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount("refresh-fixture");
  let stored = ["initial.fixture.test"];
  read.mockImplementation(async () => ({
    canEdit: true, access: { joinMode: "domain_request", allowedDomains: [...stored], ssoProvider: null, updatedAt: 1 },
  }));
  const domain = () => root.querySelector<HTMLTextAreaElement>("textarea");
  const refresh = () => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
  try {
    await act(() => render(h(AccessSettings, {}), root));
    const input = await vi.waitFor(() => {
      const field = domain();
      if (!field) throw new Error("Missing domain input");
      return field;
    });
    await act(() => {
      input.value = "draft.fixture.test";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await refresh();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(domain()?.value).toBe("draft.fixture.test");

    // Existing behavior intentionally starts over if the policy that was read changed.
    stored = ["new-saved.fixture.test"];
    await refresh();
    await vi.waitFor(() => expect(domain()?.value).toBe("new-saved.fixture.test"));
    expect(read).toHaveBeenCalledTimes(3);
    expect(write).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    read.mockReset(); write.mockReset(); setAccount("");
  }
});
