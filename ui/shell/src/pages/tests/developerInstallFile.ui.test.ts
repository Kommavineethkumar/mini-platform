// @vitest-environment happy-dom
// Flow SET-33 on the Developer page: a typed path is previewed with the host's own package preview before the install review,
// an older host without that preview goes straight to the review as before, and Review and install hands the package on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeAllPopups } from "@mini/kit";
import { api, HostError } from "../../api/client";
import { Developer } from "../settings/Developer";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  vi.spyOn(api, "status").mockResolvedValue({ version: "1.0.0", role: "local", profile: "p", uptimeMs: 1000, portals: [] } as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { closeAllPopups(); render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const typePath = async (v: string) => {
  const input = must(root.querySelector<HTMLInputElement>('input[placeholder$=".minipkg"]'), "path field");
  await act(async () => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { must(button("Install"), "Install").click(); });
  await flush();
};
const page = async () => { await act(async () => { render(h(Developer, { params: {}, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never), root); }); await flush(); };

describe("Install from file on the Developer page (SET-33)", () => {

  it("names each creator path by its purpose, not its example", async () => {
    const inspect = vi.spyOn(api, "inspectPackage");
    const link = vi.spyOn(api, "devLink");
    const publish = vi.spyOn(api, "publish");
    await page();
    const file = must(root.querySelector<HTMLInputElement>('input[placeholder$=".minipkg"]'), "path field");
    const folder = must(root.querySelector<HTMLInputElement>('input[placeholder="~/projects/my-app"]'), "folder field");
    expect([file, folder].map((input) => input.getAttribute("aria-label"))).toEqual(["Package file path", "Dev app folder path"]);
    for (const input of [file, folder]) {
      expect(input.tabIndex).toBe(0);
      input.focus();
      expect(document.activeElement).toBe(input);
    }
    expect(inspect).not.toHaveBeenCalled();
    expect(link).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
  it("shows the drop zone with Choose…, and previews a typed path before the install review", async () => {
    const inspect = vi.spyOn(api, "inspectPackage").mockResolvedValue({ appId: "dev.x.notes", name: "Notes Plus", version: "0.3.0", publisher: "Example Co", sha256: "abcdef0123456789", capabilities: [{ id: "net.fetch", autoGranted: false }] } as never);
    await page();
    expect(root.querySelector('[data-testid="package-drop"]')).not.toBeNull();
    expect(button("Choose…")).toBeTruthy();
    await typePath("/tmp/notes-0.3.0.minipkg");
    expect(inspect).toHaveBeenCalledWith("/tmp/notes-0.3.0.minipkg");
    const card = root.querySelector('[data-testid="package-preview"]');
    expect(card?.textContent).toContain("Notes Plus");
    expect(card?.textContent).toContain("asks for 1 permission");
    expect(root.querySelector('[data-testid="package-drop"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Who is this for?");
    await act(async () => { must(button("Review and install"), "Review and install").click(); });
    // Alone on this computer there is nobody else to choose: the review comes next.
    expect(document.body.textContent).toContain("Install Notes PlusFor you only.");
  });
  it("goes straight to the install review when the host has no package preview", async () => {
    vi.spyOn(api, "inspectPackage").mockRejectedValue(new HostError(404, { code: "not_found", message: "Not found" } as never));
    // The host is still reading the package: an answer would turn the title into what came of it.
    vi.spyOn(api, "install").mockReturnValue(new Promise(() => {}));
    await page();
    await typePath("/tmp/notes-0.3.0.minipkg");
    expect(root.querySelector('[data-testid="package-preview"]')).toBeNull();
    expect(document.body.textContent).toContain("Install notes-0.3.0For you only.");
  });
  it("Cancel puts the drop zone back", async () => {
    vi.spyOn(api, "inspectPackage").mockResolvedValue({ appId: "a.b", name: "AB", version: "1", publisher: "", sha256: "00", capabilities: [] } as never);
    await page();
    await typePath("/tmp/ab.minipkg");
    expect(root.querySelector('[data-testid="package-preview"]')?.textContent).toContain("asks for nothing");
    await act(async () => { must(button("Cancel"), "Cancel").click(); });
    expect(root.querySelector('[data-testid="package-drop"]')).not.toBeNull();
  });
});
