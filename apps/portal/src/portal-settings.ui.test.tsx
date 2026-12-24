// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PortalSettingsView } from "./portal";

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), adminSettings: api.get, adminSaveSettings: api.save }));
const { PortalSettings, addressProblem } = await import("./sections/PortalSettings");

const root = document.body.appendChild(document.createElement("div"));
const view = (over: Partial<PortalSettingsView> = {}): PortalSettingsView => ({ publicUrl: { value: null, fixed: false }, signUp: { value: "open", fixed: false }, ...over });
const open = async () => { await act(async () => { render(<PortalSettings account="acct_1" />, root); }); await act(async () => { await Promise.resolve(); }); };
const save = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Save settings");
const type = (v: string) => act(() => { const i = root.querySelector("input"); if (!i) throw new Error("no address field"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(() => { api.get.mockReset().mockResolvedValue(view()); api.save.mockReset().mockResolvedValue(view()); });
afterEach(() => act(() => render(null, root)));

describe("the portal's own settings", () => {
  it("offers Save only once something changed, and sends only that", async () => {
    await open();
    expect(save()).toBeUndefined();
    await type("https://portal.example.com/");
    await act(async () => save()?.click());
    expect(api.save).toHaveBeenCalledExactlyOnceWith("acct_1", { publicUrl: "https://portal.example.com" });
  });

  it("shows what was set where the server is started without letting it be changed", async () => {
    api.get.mockResolvedValue(view({ publicUrl: { value: "https://p.example.com", fixed: true }, signUp: { value: "invite", fixed: true } }));
    await open();
    expect(root.querySelector("input")?.disabled).toBe(true);
    expect(root.textContent).toContain("Set where this server is started");
    expect(save()).toBeUndefined();
  });

  it("is not shown on a portal that does not have them", async () => {
    api.get.mockRejectedValue(new Error("No such endpoint."));
    await open();
    expect(root.textContent).toBe("");
  });

  it("takes an address with nothing after the name", () => {
    for (const ok of ["", "https://portal.example.com", "https://Portal.example.com:8443/", "http://10.0.0.4:7420"]) expect(addressProblem(ok)).toBe("");
    for (const bad of ["portal.example.com", "https://portal.example.com/team", "ftp://portal.example.com", "https://me@portal.example.com"]) expect(addressProblem(bad)).not.toBe("");
  });
});
