// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Organisation } from "./sections/Organisation";

const fixture = vi.hoisted(() => ({ webhooksInUse: false, orgId: "fixture-org", savedName: "Saved organisation", savedColor: "", patch: vi.fn(), reloadOrg: vi.fn(async () => {}), reloadMe: vi.fn(async () => {}) }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "fixture-account", me: { user: { id: "fixture-user" } }, org: { id: fixture.orgId, name: fixture.savedName }, orgInfo: { name: fixture.savedName, color: fixture.savedColor }, role: "owner",
  reloadOrg: fixture.reloadOrg, reloadMe: fixture.reloadMe,
}) }));
vi.mock("./portal", () => ({ patchOrg: fixture.patch }));
vi.mock("./sections/AccessSettings", () => ({ AccessSettings: () => null }));
vi.mock("./sections/BotSharing", () => ({ BotSharing: () => null }));
vi.mock("./sections/FederationSettings", () => ({ FederationSettings: () => null }));
vi.mock("./sections/Governance", async () => {
  const { useEffect } = await import("preact/hooks");
  return {
    SsoSection: () => "sso section",
    // Reports whether a webhook is saved, as the real section does once its list has loaded.
    WebhooksSection: ({ onInUse }: { onInUse?: (inUse: boolean) => void }) => { useEffect(() => { onInUse?.(fixture.webhooksInUse); }, []); return "webhooks section"; },
  };
});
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
    expect(fixture.patch).toHaveBeenCalledExactlyOnceWith("fixture-org", { name: "設計チーム" });
  } finally {
    await act(() => render(null, root));
    fixture.patch.mockReset();
    root.remove();
  }
});

it("keeps the set-up-once sections under Advanced, opened by itself only when one is in use", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const head = () => root.querySelector<HTMLButtonElement>("#org-advanced-btn");
  const body = () => root.querySelector<HTMLElement>("#org-advanced-body");
  try {
    fixture.webhooksInUse = false;
    await act(() => render(<Organisation />, root));
    expect(head()?.textContent).toContain("Advanced");
    expect(head()?.getAttribute("aria-expanded")).toBe("false");
    expect(body()?.hidden).toBe(true);
    // Nothing is removed: the sections stay mounted inside the fold and one press shows them.
    expect(body()?.textContent).toContain("sso section");
    await act(() => { head()?.click(); });
    expect(body()?.hidden).toBe(false);
    await act(() => render(null, root));

    fixture.webhooksInUse = true;
    await act(() => render(<Organisation />, root));
    expect(head()?.getAttribute("aria-expanded")).toBe("true");
    expect(body()?.hidden).toBe(false);
    // The person's own choice wins after that.
    await act(() => { head()?.click(); });
    expect(body()?.hidden).toBe(true);
  } finally {
    fixture.webhooksInUse = false;
    await act(() => render(null, root));
    root.remove();
  }
});

it("preserves an unsaved organisation name when only the saved colour changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const paint = () => act(() => render(<Organisation />, root));
  fixture.patch.mockReset().mockResolvedValue(undefined);
  try {
    await paint();
    const name = root.querySelector<HTMLInputElement>("input:not([aria-label])");
    const colour = root.querySelector<HTMLInputElement>('[aria-label="Colour as hex"]');
    if (!name || !colour) throw new Error("Branding form controls missing");
    await act(() => {
      name.value = "Unsaved local name";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    fixture.savedColor = "#2c9f6b";
    await paint();
    expect(name.value).toBe("Unsaved local name");
    expect(colour.value).toBe("#2c9f6b");
    expect(fixture.patch).not.toHaveBeenCalled();
    fixture.savedName = "Newly saved elsewhere";
    await paint();
    expect(name.value).toBe("Newly saved elsewhere");
    expect(fixture.patch).not.toHaveBeenCalled();
  } finally {
    fixture.savedName = "Saved organisation";
    fixture.savedColor = "";
    fixture.patch.mockReset();
    await act(() => render(null, root));
    root.remove();
  }
});

it("saves only the edited branding field so another administrator’s update is preserved", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  // The form has not received the other administrator’s newly saved colour.
  fixture.savedColor = "#1f4fd1";
  const stored = { name: fixture.savedName, color: "#2c9f6b", logoSvg: "<svg/>" };
  fixture.patch.mockReset().mockImplementation(async (_org, changes) => { Object.assign(stored, changes); });
  try {
    await act(() => render(<Organisation />, root));
    const name = root.querySelector<HTMLInputElement>("input:not([aria-label])");
    const save = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Save changes");
    if (!name || !save) throw new Error("Missing branding controls");
    await act(() => {
      name.value = "Engineering";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => save.click());
    expect(fixture.patch).toHaveBeenCalledExactlyOnceWith("fixture-org", { name: "Engineering" });
    expect(stored).toEqual({ name: "Engineering", color: "#2c9f6b", logoSvg: "<svg/>" });
  } finally {
    fixture.savedColor = "";
    await act(() => render(null, root));
    fixture.patch.mockReset();
    root.remove();
  }
});

it("keeps a late branding save from refreshing another organisation", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: () => void;
  fixture.patch.mockReset().mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  fixture.reloadOrg.mockClear();
  fixture.reloadMe.mockClear();
  const show = () => act(() => render(<Organisation />, root));
  const changeName = (text: string) => {
    const field = root.querySelector<HTMLInputElement>("input:not([aria-label])");
    if (!field) throw new Error("Missing organisation name");
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const save = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save changes");
  try {
    await show();
    await act(() => changeName("Original branding draft"));
    await act(() => save()?.click());
    expect(fixture.patch).toHaveBeenCalledExactlyOnceWith("fixture-org", { name: "Original branding draft" });
    fixture.orgId = "other-org";
    await show();
    await act(() => finish());
    expect(fixture.reloadOrg).not.toHaveBeenCalled();
    expect(fixture.reloadMe).not.toHaveBeenCalled();
    fixture.patch.mockResolvedValue(undefined);
    await act(() => changeName("Fresh branding"));
    await act(() => save()?.click());
    expect(fixture.patch).toHaveBeenLastCalledWith("other-org", { name: "Fresh branding" });
    expect(fixture.reloadOrg).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(fixture.reloadMe).toHaveBeenCalledTimes(1));
  } finally {
    fixture.orgId = "fixture-org";
    fixture.patch.mockReset();
    fixture.reloadOrg.mockClear();
    fixture.reloadMe.mockClear();
    await act(() => render(null, root));
    root.remove();
  }
});

it("sets the logo from a chosen picture, says what is wrong with one that cannot be used, and removes it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  fixture.patch.mockReset().mockResolvedValue(undefined);
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const choose = (file: File) => act(async () => {
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Missing logo picker");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  try {
    await act(() => render(<Organisation />, root));
    expect(button("Remove logo")).toBeUndefined();
    await choose(new File(["not a picture"], "notes.svg", { type: "image/svg+xml" }));
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("could not read that picture"));
    expect(button("Save changes")?.disabled).toBe(true);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
    await choose(new File([`<?xml version="1.0"?>${svg}`], "logo.svg", { type: "image/svg+xml" }));
    await vi.waitFor(() => expect(root.querySelector('img[alt="Logo preview"]')).toBeTruthy());
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await act(async () => button("Save changes")?.click());
    expect(fixture.patch).toHaveBeenCalledExactlyOnceWith("fixture-org", { logoSvg: svg });
    await vi.waitFor(() => expect(button("Remove logo")?.disabled).toBe(false));
    await act(() => button("Remove logo")?.click());
    expect(root.querySelector('img[alt="Logo preview"]')).toBeNull();
  } finally {
    await act(() => render(null, root));
    fixture.patch.mockReset();
    root.remove();
  }
});
