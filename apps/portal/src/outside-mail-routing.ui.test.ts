// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { OutsideMail } from "./sections/FederationSettings";

const fx = vi.hoisted(() => ({
  save: vi.fn(), read: vi.fn(),
  orgs: [{ id: "one", name: "One" }, { id: "two", name: "Two" }] as { id: string; name: string; slug?: string }[],
}));
vi.mock("./session", () => ({ useSession: () => ({ me: { orgs: fx.orgs } }) }));
vi.mock("./portal", async orig => ({ ...await orig<typeof import("./portal")>(),
  myFederation: async () => fx.read() ?? ({ portal: { enabled: true }, address: "example@fixture.invalid", chosen: null, receiveOrg: { name: "One" } }),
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
    fx.read.mockReset();
  }
});

it.each(["chosen", "default", "duplicate short names", "unsupported short name", "unverified receipt"] as const)(
  "shows an exact readable outside-mail destination without a routing write (%s)", async (trial) => {
    const root = document.body.appendChild(document.createElement("div"));
    const previous = fx.orgs;
    const leftSlug = trial === "duplicate short names" ? "studio-east" : trial === "unsupported short name" ? "invalid/name" : "studio-west";
    fx.orgs = [{ id: "acct/one", name: "Studio", slug: leftSlug }, { id: "acct/two", name: "Studio", slug: "studio-east" },
      { id: "acct/research", name: "Research", slug: "research" }];
    const isDefault = trial === "default";
    fx.read.mockReturnValue({
      portal: { enabled: true }, address: "user:amy", chosen: isDefault ? null : "one", receiveOrg: {
        id: isDefault ? "two" : "one", name: "Studio", slug: isDefault ? "studio-east" : trial === "unverified receipt" ? "different-claim" : leftSlug,
      },
    });
    try {
      await act(() => render(h(OutsideMail, {}), root));
      await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
      const field = root.querySelector("select");
      if (!field) throw new Error("Missing arrival choice");
      const proveLabels = trial !== "unsupported short name" && trial !== "duplicate short names";
      const arrival = proveLabels && trial !== "unverified receipt" ? `Studio · ${isDefault ? "studio-east" : "studio-west"}` : "Studio";
      expect([...field.options].map(o => [o.value, o.textContent])).toEqual([
        ["", isDefault ? `Default (${arrival})` : "Default (the oldest)"],
        ["one", proveLabels ? "Studio · studio-west" : "Studio"], ["two", proveLabels ? "Studio · studio-east" : "Studio"], ["research", "Research"],
      ]);
      expect(field.value).toBe(isDefault ? "" : "one");
      expect(root.textContent).toContain(`arrives in ${arrival}`);
      if (arrival === "Studio") expect(root.textContent).not.toContain("arrives in Studio ·");
      expect(fx.read).toHaveBeenCalledTimes(1);
      expect(fx.save).not.toHaveBeenCalled();
    } finally {
      await act(() => render(null, root));
      root.remove();
      fx.orgs = previous;
      fx.read.mockReset();
    }
  },
);
