// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ConfirmHost } from "./kitx";
import { setAccount } from "./portal";
import { Shared } from "./sections/Shared";

const fx = vi.hoisted(() => ({ retract: vi.fn(), base: "fixture" }));
vi.mock("./session", () => ({ useSession: () => ({
  account: fx.base, role: "admin", nav: { params: { tab: "skills" } },
  me: { user: { id: "viewer" } }, org: { id: "org", name: "Fixture", workspaces: [] },
}), useLive: () => {} }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  scopedSkills: async () => [{ name: "release-guide", version: 1, body: "Fixture instructions", publishedAt: 1 }],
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
