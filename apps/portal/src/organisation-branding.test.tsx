// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Organisation } from "./sections/Organisation";

const fixture = vi.hoisted(() => ({ patch: vi.fn(), reloadOrg: vi.fn(async () => {}), reloadMe: vi.fn(async () => {}) }));
vi.mock("./session", () => ({ useSession: () => ({
  org: { id: "fixture-org", name: "Saved organisation" }, role: "owner",
  reloadOrg: fixture.reloadOrg, reloadMe: fixture.reloadMe,
}) }));
vi.mock("./portal", () => ({ patchOrg: fixture.patch }));
vi.mock("./sections/AccessSettings", () => ({ AccessSettings: () => null }));
vi.mock("./sections/BotSharing", () => ({ BotSharing: () => null }));
vi.mock("./sections/FederationSettings", () => ({ FederationSettings: () => null }));
vi.mock("./sections/Governance", () => ({ SsoSection: () => null, WebhooksSection: () => null }));
vi.mock("./sections/IdentityGroups", () => ({ IdentityGroupsSection: () => null }));

it("validates and saves the current organisation branding once before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish: () => void = () => {};
  fixture.patch.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  try {
    await act(() => render(<Organisation />, root));
    const name = root.querySelector<HTMLInputElement>("input:not([aria-label])");
    const colour = root.querySelector<HTMLInputElement>('[aria-label="Colour as hex"]');
    const logo = root.querySelector("textarea");
    const save = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Save changes");
    if (!name || !colour || !logo || !save) throw new Error("Branding form controls missing");
    const enter = (control: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      control.value = value;
      control.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => enter(name, "Intermediate name"));
    await act(() => { enter(colour, "#bad"); save.click(); });
    expect(fixture.patch).not.toHaveBeenCalled();
    await act(() => enter(colour, "#1f4fd1"));
    const image = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="5"/></svg>';
    await act(() => { enter(name, "Final fixture name"); enter(colour, "#2c9f6b"); enter(logo, image); save.click(); save.click(); });
    expect(fixture.patch).toHaveBeenCalledExactlyOnceWith("fixture-org", { name: "Final fixture name", color: "#2c9f6b", logoSvg: image });
    expect(name.disabled).toBe(true);
    expect(colour.disabled).toBe(true);
    expect(logo.disabled).toBe(true);
  } finally {
    await act(async () => { finish(); });
    await act(() => render(null, root));
    root.remove();
  }
});

it("uses the finished organisation name on invitations, not text still being composed", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  fixture.patch.mockReset().mockResolvedValue(undefined);
  try {
    await act(() => render(<Organisation />, root));
    const name = root.querySelector<HTMLInputElement>("input:not([aria-label])");
    const save = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === "Save changes");
    if (!name || !save) throw new Error("Branding name or save control missing");
    const enter = (value: string) => { name.value = value; name.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => enter("Earlier name"));
    await act(() => {
      name.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      enter("sekkei");
      save.click();
    });
    expect(fixture.patch).not.toHaveBeenCalled();
    await act(async () => {
      name.value = "設計チーム";
      name.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      save.click(); save.click();
    });
    expect(fixture.patch).toHaveBeenCalledExactlyOnceWith("fixture-org", { name: "設計チーム", color: null, logoSvg: null });
  } finally {
    await act(() => render(null, root));
    fixture.patch.mockReset();
    root.remove();
  }
});
