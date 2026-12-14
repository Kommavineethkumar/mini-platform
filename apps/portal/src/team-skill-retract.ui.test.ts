// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ConfirmHost } from "./kitx";
import { setAccount } from "./portal";
import { Shared } from "./sections/Shared";

const fx = vi.hoisted(() => ({ retract: vi.fn(), base: "fixture", list: vi.fn(async () => [{ name: "release-guide", version: 1, body: "Fixture instructions", publishedAt: 1 }]) }));
vi.mock("./session", () => ({ useSession: () => ({
  account: fx.base, role: "admin", nav: { params: { tab: "skills" } },
  me: { user: { id: "viewer" } }, org: { id: "org", name: "Fixture", workspaces: [] },
}), useLive: () => {} }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  scopedSkills: fx.list,
  scopedSkillVersions: async () => [],
  retractScopedSkill: fx.retract,
}));
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
  .find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const need = (label: string) => {
  const found = button(label);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
};

it.each(["closed", "another account", "current"] as const)("only retracts from the current skill review (%s)", async scenario => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount(fx.base);
  try {
    await act(() => render([h(Shared, {}), h(ConfirmHost, {})], root));
    const row = () => [...root.querySelectorAll<HTMLButtonElement>(".portal-rowbtn")].find(b => b.textContent?.includes("release-guide"));
    await vi.waitFor(() => expect(row()).toBeDefined());
    await act(() => row()?.click());
    await act(() => need("Retract").click());
    await vi.waitFor(() => expect(button("Retract skill")?.disabled).toBe(false));
    const confirm = need("Retract skill");
    if (scenario === "closed") await act(() => render(h(ConfirmHost, {}), root));
    await act(async () => {
      if (scenario === "another account") setAccount("different-account");
      confirm.click();
    });
    if (scenario === "current") expect(fx.retract).toHaveBeenCalledExactlyOnceWith("org", { kind: "org" }, "release-guide");
    else expect(fx.retract).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    fx.retract.mockReset();
  }
});

it("keeps a current team skills filter clearable when the refreshed list becomes short", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const skill = (name: string) => ({ name, version: 1, body: "Fixture instructions", publishedAt: 1 });
  const guide = skill("release-guide");
  fx.list.mockClear().mockResolvedValueOnce([guide, ...Array.from({ length: 6 }, (_, i) => skill(`fixture-skill-${i}`))])
    .mockResolvedValueOnce([guide]);
  setAccount(fx.base);
  const field = () => root.querySelector<HTMLInputElement>('input[placeholder="Search skills"]');
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(h(Shared, {}), root));
    await vi.waitFor(() => expect(field()).not.toBeNull());
    const search = field()!;
    await act(() => type(search, "fixture-skill-0"));
    expect(root.textContent).toContain("fixture-skill-0");
    expect(root.textContent).not.toContain("release-guide");
    await act(async () => { window.dispatchEvent(new Event("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(root.textContent).toContain("No skills match"));
    expect(field()).toBe(search);
    expect(search.value).toBe("fixture-skill-0");
    await act(() => type(search, ""));
    expect(root.textContent).toContain("release-guide");
    expect(root.textContent).not.toContain("No skills match");
    expect(field()).toBeNull();
    expect(fx.list.mock.calls).toEqual([["org", { kind: "org" }], ["org", { kind: "org" }]]);
    expect(fx.retract).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    fx.list.mockClear();
  }
});
