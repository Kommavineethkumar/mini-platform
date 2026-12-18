// @vitest-environment happy-dom
// Band-level Mini update mark (flows SHL-02 and UPD-04, shell.html#flow=SHL-02, settings.html#flow=UPD-04): while the host's
// scheduled check says a newer Mini exists, the top band shows one update icon. Pressing it opens a small sheet (never a modal)
// with the version, its release date and how it installs today; Later closes it, Details opens Settings › About and Open
// release page links the page the host built. With no newer Mini it shows nothing. Nothing is fetched or sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const openCore = vi.fn(async () => undefined);
vi.mock("../state/store", () => ({ openCore: (...a: unknown[]) => openCore(...(a as [])) }));
vi.mock("../state/appUpdate", async () => {
  const { signal } = await import("@preact/signals");
  return { appUpdate: signal(null) };
});

import { APP_UPDATE_HOW, AppUpdateBand, appUpdateBandLabel, appUpdateFacts, appUpdatePage } from "./AppUpdateBand";
import { appUpdate } from "../state/appUpdate";

let root: HTMLElement;
const status = (available: boolean, extra: Record<string, unknown> = {}) => ({ current: "1.4.0", configured: true, enabled: true, checkedAt: 1, error: null,
  stage: null, canDownload: false,
  available: available ? { version: "1.5.0", url: "https://example.invalid/r", prerelease: false, published: "2026-11-02T10:00:00Z", ...extra } : null });
const label = "Mini 1.5.0 is available. Show details";
const icon = () => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const sheet = () => document.querySelector<HTMLElement>('[data-testid="app-update-sheet"]');
const button = (text: string) => [...(sheet()?.querySelectorAll<HTMLElement>("button, a") ?? [])].find((b) => b.textContent?.trim() === text);
const fetchSpy = vi.fn();

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); openCore.mockClear(); appUpdate.value = null;
  fetchSpy.mockClear(); vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

describe("the words", () => {
  it("says which version is waiting", () => {
    expect(appUpdateBandLabel("1.5.0")).toBe(label);
  });

  it("gives the release date and a pre-release, and nothing it does not know", () => {
    expect(appUpdateFacts({ published: "2026-11-02T10:00:00Z", prerelease: false })).toBe("Released Nov 2, 2026");
    expect(appUpdateFacts({ published: "2026-11-02T10:00:00Z", prerelease: true })).toBe("Released Nov 2, 2026 · pre-release");
    expect(appUpdateFacts({ published: null, prerelease: true })).toBe("pre-release");
    expect(appUpdateFacts({ published: "not a date", prerelease: false })).toBe("");
  });

  it("says plainly that the install is by hand and the data stays", () => {
    expect(APP_UPDATE_HOW).toContain("does not download or install updates by itself");
    expect(APP_UPDATE_HOW).toContain("SHA256SUMS");
    expect(APP_UPDATE_HOW).toContain("Your data stays");
  });

  it("links only an https release page", () => {
    expect(appUpdatePage({ url: "https://github.com/acme/mini/releases/tag/v1.5.0" })).toBe("https://github.com/acme/mini/releases/tag/v1.5.0");
    expect(appUpdatePage({ url: "http://evil.example/x" })).toBe("");
    expect(appUpdatePage({ url: "javascript:alert(1)" })).toBe("");
  });
});

describe("the icon and its sheet", () => {
  it("shows nothing while no newer Mini is known", () => {
    act(() => render(h(AppUpdateBand, {}), root));
    expect(root.querySelector("button")).toBeNull();
    act(() => { appUpdate.value = status(false); });
    expect(root.querySelector("button")).toBeNull();
  });

  it("shows one quiet icon and opens a sheet with the version, date and how it installs", () => {
    act(() => { appUpdate.value = status(true); });
    act(() => render(h(AppUpdateBand, {}), root));
    expect(icon()?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(sheet()).toBeNull();
    act(() => { icon()?.click(); });
    expect(icon()?.getAttribute("aria-expanded")).toBe("true");
    expect(sheet()?.textContent).toContain("Mini 1.5.0");
    expect(sheet()?.textContent).toContain("Released Nov 2, 2026");
    expect(sheet()?.textContent).toContain(APP_UPDATE_HOW);
    expect(openCore).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([true, false])("reaches every update action with Tab without trapping it (release link: %s)", (hasLink) => {
    act(() => { appUpdate.value = status(true, hasLink ? {} : { url: "http://example.invalid/r" }); });
    act(() => render(h(AppUpdateBand, {}), root));
    const opener = icon();
    if (!opener) throw new Error("Missing update details button");
    opener.focus();
    act(() => { opener.click(); });
    const press = (key: string, shiftKey = false) => act(() => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(button("Later"));
    press("Tab");
    expect(document.activeElement).toBe(button("Details"));
    if (hasLink) {
      press("Tab");
      expect(document.activeElement).toBe(button("Open release page"));
      press("Tab", true);
      expect(document.activeElement).toBe(button("Details"));
    }
    press("Tab", true);
    expect(document.activeElement).toBe(button("Later"));
    press("Tab", true);
    expect(sheet()).toBeNull();
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(openCore).not.toHaveBeenCalled();
  });

  it("Later closes the sheet and keeps the icon", () => {
    act(() => { appUpdate.value = status(true); });
    act(() => render(h(AppUpdateBand, {}), root));
    act(() => { icon()?.click(); });
    act(() => { button("Later")?.click(); });
    expect(sheet()).toBeNull();
    expect(icon()).not.toBeNull();
    expect(openCore).not.toHaveBeenCalled();
  });

  it("Details opens Settings › About", () => {
    act(() => { appUpdate.value = status(true); });
    act(() => render(h(AppUpdateBand, {}), root));
    act(() => { icon()?.click(); });
    act(() => { button("Details")?.click(); });
    expect(openCore).toHaveBeenCalledWith("settings", "", { section: "about" });
    expect(sheet()).toBeNull();
  });

  it("Open release page links the page the host built, in a new window", () => {
    act(() => { appUpdate.value = status(true); });
    act(() => render(h(AppUpdateBand, {}), root));
    act(() => { icon()?.click(); });
    const a = button("Open release page") as HTMLAnchorElement | undefined;
    expect(a?.tagName).toBe("A");
    expect(a?.getAttribute("href")).toBe("https://example.invalid/r");
    expect(a?.getAttribute("target")).toBe("_blank");
    expect(a?.getAttribute("rel")).toContain("noopener");
  });

  it("offers no link when the page is not https", () => {
    act(() => { appUpdate.value = status(true, { url: "http://example.invalid/r" }); });
    act(() => render(h(AppUpdateBand, {}), root));
    act(() => { icon()?.click(); });
    expect(button("Open release page")).toBeUndefined();
    expect(button("Details")).not.toBeUndefined();
  });

  it.each([
    ["different version", { version: "1.5.1", url: "https://example.invalid/r2" }],
    ["different release URL", { url: "https://example.invalid/corrected-r" }],
  ] as const)("requires a new deliberate open for a %s", async (_case, replacement) => {
    act(() => { appUpdate.value = status(true); });
    act(() => render(h(AppUpdateBand, {}), root));
    act(() => { icon()?.click(); });
    expect(button("Open release page")?.getAttribute("href")).toBe("https://example.invalid/r");

    await act(() => { appUpdate.value = status(true, replacement); });
    expect(sheet()).toBeNull();
    const current = () => root.querySelector<HTMLButtonElement>(".tb-update button");
    expect(current()?.getAttribute("aria-expanded")).toBe("false");
    act(() => { current()?.click(); });
    expect(button("Open release page")?.getAttribute("href")).toBe(replacement.url);

    await act(() => { appUpdate.value = status(true); });
    expect(sheet()).toBeNull();
    expect(icon()?.getAttribute("aria-expanded")).toBe("false");
    act(() => { icon()?.click(); });
    expect(button("Open release page")?.getAttribute("href")).toBe("https://example.invalid/r");
    expect(openCore).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refreshes metadata for the same release without closing its details", () => {
    act(() => { appUpdate.value = status(true); });
    act(() => render(h(AppUpdateBand, {}), root));
    act(() => { icon()?.click(); });
    act(() => { appUpdate.value = status(true, { published: "2026-11-03T10:00:00Z" }); });
    expect(sheet()?.textContent).toContain("Released Nov 3, 2026");
    expect(button("Open release page")?.getAttribute("href")).toBe("https://example.invalid/r");
    expect(icon()?.getAttribute("aria-expanded")).toBe("true");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("goes away with the sheet once the status says none", () => {
    act(() => { appUpdate.value = status(true); });
    act(() => render(h(AppUpdateBand, {}), root));
    act(() => { icon()?.click(); });
    act(() => { appUpdate.value = status(false); });
    expect(root.querySelector("button")).toBeNull();
    expect(sheet()).toBeNull();
  });
});
