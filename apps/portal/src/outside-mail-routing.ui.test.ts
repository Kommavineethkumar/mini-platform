// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { OutsideMail } from "./sections/FederationSettings";

const fx = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ me: { orgs: [{ id: "one", name: "One" }, { id: "two", name: "Two" }] } }) }));
vi.mock("./portal", async orig => ({ ...await orig<typeof import("./portal")>(),
  myFederation: async () => ({ portal: { enabled: true }, address: "example@fixture.invalid", chosen: null, receiveOrg: { name: "One" } }),
  putMyFederation: fx.save,
}));

it("does not overlap outside-mail routing changes while the first selection is saving", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish: (() => void) | undefined;
  const first = new Promise(resolve => {
    finish = () => resolve({ portal: { enabled: true }, address: "example@fixture.invalid", chosen: "one", receiveOrg: { name: "One" } });
  });
  fx.save.mockReturnValueOnce(first).mockResolvedValueOnce({
    portal: { enabled: true }, address: "example@fixture.invalid", chosen: "two", receiveOrg: { name: "Two" },
  });
  try {
    await act(() => render(h(OutsideMail, {}), root));
    await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
    const field = root.querySelector("select");
    if (!field || !finish) throw new Error("Missing routing field or fixture reply");
    const change = (value: string) => { field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(() => { change("one"); change("two"); });
    expect(fx.save.mock.calls).toEqual([["one"]]);
    expect(field.disabled).toBe(true);
    await act(async () => finish?.());
    await vi.waitFor(() => expect(field.disabled).toBe(false));
    await act(async () => change("two"));
    expect(fx.save.mock.calls).toEqual([["one"], ["two"]]);
    await vi.waitFor(() => expect(root.textContent).toContain("arrives in Two"));
  } finally {
    await act(() => render(null, root));
    root.remove();
    fx.save.mockReset();
  }
});
