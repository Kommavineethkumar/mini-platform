// @vitest-environment happy-dom
// The Browser engine screens, rendered: Settings › Browser engine and the first-run step.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { EngineInfo, SwitchResult } from "../../api/client";
import { api, normalizeEngines } from "../../api/client";
import { apps } from "../../state/store";
import { Engine, EngineRow, SwitchDialog } from "../settings/engine";
import { EngineChoice } from "../onboarding/EngineStep";
import { BrowserEngine } from "../onboarding";
import { onboardingCards } from "../settings/engineLogic";
import { focusSettingSoon } from "../settings/SettingsUi";
import { must } from "../../testSupport";

const MB = 1024 * 1024;
const system = (o: Partial<EngineInfo> = {}): EngineInfo => ({ id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true, features: { devtools: true }, ...o });
const chromium = (o: Partial<EngineInfo> = {}): EngineInfo => ({ id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: false, version: "157.0.8103.38", downloadBytes: 203 * MB, available: true, features: { extensions: "chrome", devtools: true }, ...o });

let root: HTMLDivElement;
let sockets: { onmessage?: (m: { data: string }) => void; onopen?: () => void; close(): void }[] = [];
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  sockets = [];
  vi.stubGlobal("WebSocket", class { onmessage?: any; onopen?: any; onclose?: any; onerror?: any; constructor() { sockets.push(this as any); } close() {} });
  vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const text = () => root.textContent ?? "";
const button = (label: string | RegExp) => [...root.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent === label : label.test(b.textContent ?? "")))!;
const click = async (el: Element | undefined) => { expect(el).toBeDefined(); await act(() => { (el as HTMLElement).click(); }); };
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };

function mockApi(list: EngineInfo[], extra: Partial<Record<string, unknown>> = {}) {
  vi.spyOn(api, "engines").mockResolvedValue(list);
  vi.spyOn(api, "coreSettings").mockResolvedValue((extra.core as Record<string, unknown>) ?? {});
  vi.spyOn(api, "settings").mockResolvedValue((extra.browser as Record<string, unknown>) ?? {});
  vi.spyOn(api, "saveSettings").mockResolvedValue(undefined as never);
  // The Engine per site list reads the Browser's own site rules (none here).
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "browser-token" });
  vi.spyOn(api, "capAs").mockResolvedValue({ value: null } as never);
}

describe("Settings › Advanced › Browser engine", () => {
  const page = (toast = vi.fn()) => ({ toast, navigate: vi.fn(), openApp: vi.fn(), params: {} });

  it("shows the engine in use, each engine's size, version and features, and the ask option", async () => {
    mockApi([system(), chromium(), { ...chromium(), id: "dev.mini.engine.webkit", family: "webkit", label: "WebKit", downloaded: true }]);
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    expect(must(root.querySelector('[data-testid="engine-current"]')).textContent).toContain("Built-in · WebKit (Safari's engine)");
    const row = must(root.querySelector('[data-engine="dev.mini.engine.chromium"]'));
    expect(row.getAttribute("data-status")).toBe("not-downloaded");
    expect(row.textContent).toContain("Version 157.0.8103.38");
    expect(row.textContent).toContain("Extensions: Chrome extensions");
    expect(row.textContent).toContain("DevTools: yes");
    expect(row.textContent).toContain("Chromium · developer preview");
    expect(row.textContent).toContain("Intended for developers. A testing build (Chrome for Testing); updates come through Mini.");
    expect(row.textContent).toContain("DRM video: not known");
    expect(row.textContent).toContain("Download 203 MB");
    expect(must(root.querySelector('[data-engine="system"]')).getAttribute("data-status")).toBe("current");
    expect(must(root.querySelector('[role="switch"]')).getAttribute("aria-checked")).toBe("true");
  });

  it.each(["dev.mini.engine.chromium", "cef"])("shows download progress and offers to switch when %s is ready", async (id) => {
    mockApi([system(), chromium({ id })]);
    const dl = vi.spyOn(api, "downloadEngine").mockResolvedValue({});
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    await click(button(/^Download/));
    expect(dl).toHaveBeenCalledWith(id);
    await settle();
    expect(must(root.querySelector(`[data-engine="${id}"]`)).getAttribute("data-status")).toBe("downloading");
    // the page's own event socket
    const sock = must(sockets[0]);
    await act(async () => { sock.onmessage!({ data: JSON.stringify({ type: "engine.progress", at: 1, id, phase: "downloading", received: 50 * MB, total: 200 * MB }) }); });
    const bar = must(root.querySelector('[role="progressbar"]'));
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    expect(text()).toContain("Downloading 50 MB of 200 MB · 25%");
    expect(button("Cancel")).toBeDefined();
    // ready: the list reloads and says downloaded
    vi.mocked(api.engines).mockResolvedValue([system(), chromium({ id, downloaded: true, diskBytes: 409 * MB })]);
    await act(async () => { sock.onmessage!({ data: JSON.stringify({ type: "engine.progress", at: 2, id, phase: "ready" }) }); });
    await settle();
    expect(must(root.querySelector(`[data-engine="${id}"]`)).getAttribute("data-status")).toBe("ready");
    expect(button("Switch to Chromium")).toBeDefined();
    expect(text()).toContain("409 MB on disk");
  });

  it("opens a Built-in switch confirmation requested by the runtime pack", async () => {
    mockApi([system(), chromium({ downloaded: true, current: true })]);
    const switchEngine = vi.spyOn(api, "switchEngine").mockResolvedValue({ cookies: { moved: 0, skipped: 0 }, notMoved: [], warnings: [] });
    await act(() => { render(h(Engine, { ...page(), params: { switchEngine: "system" } }), root); });
    await settle();
    expect(text()).toContain("Switch to Built-in?");
    expect(switchEngine).not.toHaveBeenCalled();
    const dialog = must(document.querySelector('[role="dialog"]'));
    await click([...dialog.querySelectorAll("button")].find((b) => b.textContent === "Switch to Built-in"));
    expect(switchEngine).toHaveBeenCalledWith("system", true);
  });

  it.each([
    ["dev.mini.engine.chromium", "Chromium", "Your browser profile stays on this computer."],
    ["cef", "Smooth Chromium", "removes this engine’s saved site data"],
  ])("explains what removing %s actually changes without promising free space", async (id, label, expected) => {
    mockApi([system(), chromium({ id, label, downloaded: true, diskBytes: 900 * MB })]);
    const drop = vi.spyOn(api, "dropEngineDownload").mockResolvedValue({});
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    const row = must(root.querySelector(`[data-engine="${id}"]`));
    expect(row.textContent).toContain("900 MB on disk");
    await click(must(row.querySelector('button[aria-haspopup="menu"]')));
    await click([...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.trim() === "Remove download"));
    const dialog = must(document.querySelector('[role="dialog"]'));
    expect(dialog.textContent).toContain("Tabs using this engine may stop working.");
    expect(dialog.textContent).toContain(expected);
    expect(dialog.textContent).not.toContain("Frees");
    expect(drop).not.toHaveBeenCalled();
    await click([...dialog.querySelectorAll("button")].find(el => el.textContent === "Cancel"));
    expect(drop).not.toHaveBeenCalled();
    expect(row.getAttribute("data-status")).toBe("ready");
  });

  it("says at once that a download stopped, and why", async () => {
    mockApi([system(), chromium()]);
    vi.spyOn(api, "downloadEngine").mockResolvedValue({});
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    await click(button(/^Download/));
    await settle();
    const row = () => must(root.querySelector('[data-engine="dev.mini.engine.chromium"]'));
    expect(row().querySelector('[role="alert"]')).toBeNull();
    await act(() => { for (const s of sockets) s.onmessage?.({ data: JSON.stringify({ type: "engine.progress", id: "dev.mini.engine.chromium", phase: "error", error: "The disk is full." }) }); });
    await settle();
    expect(row().getAttribute("data-status")).toBe("error");
    expect(row().querySelector('[role="alert"]')?.textContent).toBe("Download stopped: The disk is full.");
  });

  it("cancels a download", async () => {
    mockApi([system(), chromium()]);
    vi.spyOn(api, "downloadEngine").mockResolvedValue({});
    const drop = vi.spyOn(api, "cancelEngineDownload").mockResolvedValue({});
    const remove = vi.spyOn(api, "dropEngineDownload").mockResolvedValue({});
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    await click(button(/^Download/));
    await settle();
    await click(button("Cancel"));
    await settle();
    expect(drop).toHaveBeenCalledWith("dev.mini.engine.chromium");
    expect(remove).not.toHaveBeenCalled();
    expect(must(root.querySelector('[data-engine="dev.mini.engine.chromium"]')).getAttribute("data-status")).toBe("not-downloaded");
  });

  it("confirms a switch with what carries over and the sign-out warning, then toasts the result", async () => {
    mockApi([system(), chromium({ downloaded: true })]);
    const result: SwitchResult = { cookies: { moved: 214, skipped: 0 }, notMoved: ["localStorage"], warnings: [] };
    const sw = vi.spyOn(api, "switchEngine").mockResolvedValue(result);
    const toast = vi.fn();
    await act(() => { render(h(Engine, page(toast)), root); });
    await settle();
    await click(button("Switch to Chromium"));
    const dialog = must(document.querySelector('[role="dialog"]'));
    expect(dialog.textContent).toContain("Switch to Chromium?");
    for (const t of ["Open tabs", "History", "Bookmarks", "Saved passwords", "Cookies", "Site storage", "Some sites may sign you out"]) expect(dialog.textContent).toContain(t);
    expect(sw).not.toHaveBeenCalled();
    const confirm = [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Switch to Chromium")!;
    await click(confirm);
    await settle();
    expect(sw).toHaveBeenCalledWith("dev.mini.engine.chromium", true);
    expect(toast).toHaveBeenCalledWith("Default engine is now Chromium. Open tabs keep their engine.");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // ENG-03: one line on the page names what moved and what was skipped, from the host's counts.
    const line = root.querySelector('[data-testid="engine-switch-result"]');
    expect(line?.getAttribute("role")).toBe("status");
    expect(line?.textContent).toBe("Switched to Chromium. Moved 214 cookies; none skipped. Not moved: local storage.");
  });

  describe("changing how Mini browses to or from the CEF way (C7)", () => {
    const cef = (o: Partial<EngineInfo> = {}): EngineInfo => chromium({ id: "cef", label: "CEF", downloaded: true, ...o });
    const HOST = "Sign-ins are not carried over yet.";

    it("asks with the open-tabs line and 'Keep as it is', and writes nothing about sign-ins itself", async () => {
      const props = { from: system(), to: cef(), busy: false, onClose: vi.fn(), onConfirm: vi.fn() };
      await act(() => { render(h(SwitchDialog, props), root); });
      const dialog: Element = document.querySelector('[role="dialog"]') as Element;
      expect(dialog.getAttribute("aria-label")).toBe("Change how Mini browses");
      expect(dialog.textContent).toContain("Change how Mini browses?");
      expect([...dialog.querySelectorAll("button")].map((b) => b.textContent)).toEqual(expect.arrayContaining(["Change how Mini browses", "Keep as it is"]));
      expect(dialog.querySelector('[data-testid="switch-note"]')?.textContent).toBe("Tabs that are already open keep browsing the way they do now.");
      expect(dialog.querySelectorAll('[data-testid="switch-note"]')).toHaveLength(1);
      expect(dialog.textContent).not.toMatch(/sign|cookie/i);
      await click(button("Keep as it is"));
      expect(props.onClose).toHaveBeenCalled();
      expect(props.onConfirm).not.toHaveBeenCalled();
    });

    it("keeps the sign-out warning and Cancel for a change between the other engines", async () => {
      await act(() => { render(h(SwitchDialog, { from: system(), to: chromium({ downloaded: true }), busy: false, onClose: vi.fn(), onConfirm: vi.fn() }), root); });
      const dialog: Element = document.querySelector('[role="dialog"]') as Element;
      expect(dialog.textContent).toContain("Some sites may sign you out");
      expect(dialog.querySelector('[data-testid="switch-note"]')).toBeNull();
      expect([...dialog.querySelectorAll("button")].map((b) => b.textContent)).toContain("Cancel");
    });

    it("shows the host's warnings once in the result note after the change, and not in the toast", async () => {
      mockApi([system(), cef()]);
      vi.spyOn(api, "switchEngine").mockResolvedValue({ cookies: { moved: 0, skipped: 0 }, notMoved: [], warnings: [HOST, HOST] });
      const toast = vi.fn();
      await act(() => { render(h(Engine, page(toast)), root); });
      await settle();
      await click([...root.querySelectorAll('[data-engine="cef"] button')].find((b) => /^Switch/.test(b.textContent ?? "")));
      await click(button("Change how Mini browses"));
      await settle();
      const note = root.querySelector('[data-testid="engine-switch-result"]')?.textContent ?? "";
      expect(note).toBe(`Switched. No cookies moved; none skipped. ${HOST}`);
      expect(note.split(HOST)).toHaveLength(2);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0]?.[0]).toBe("Mini now browses the new way. Tabs that are already open keep browsing the way they do now.");
    });
  });

  it("says the result also when no cookie moved, with the host's skipped count (ENG-03)", async () => {
    mockApi([system(), chromium({ downloaded: true })]);
    vi.spyOn(api, "switchEngine").mockResolvedValue({ cookies: { moved: 0, skipped: 12 }, notMoved: [], warnings: [] });
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    expect(root.querySelector('[data-testid="engine-switch-result"]')).toBeNull();
    await click(button("Switch to Chromium"));
    await click([...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Switch to Chromium"));
    await settle();
    expect(root.querySelector('[data-testid="engine-switch-result"]')?.textContent).toBe("Switched to Chromium. No cookies moved; 12 skipped.");
  });

  it("keeps the sheet open and says what went wrong when the switch fails", async () => {
    mockApi([system(), chromium({ downloaded: true })]);
    vi.spyOn(api, "switchEngine").mockRejectedValue(new Error("The engine did not start."));
    const toast = vi.fn();
    await act(() => { render(h(Engine, page(toast)), root); });
    await settle();
    await click(button("Switch to Chromium"));
    await click([...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Switch to Chromium"));
    await settle();
    expect(must(document.querySelector('[role="dialog"]')).textContent).toContain("The engine did not start.");
    expect(toast).not.toHaveBeenCalled();
  });

  describe("an engine that cannot start", () => {
    const refusal = "macOS stopped the engine as it started. Download the engine again; if it keeps happening, use Built-in.";
    const broken = (o: Partial<EngineInfo> = {}) => chromium({ downloaded: true, diskBytes: 409 * MB, startError: { message: refusal, cause: "blocked_by_os", at: 1 }, ...o });

    it("says why on the engine's row, with Try again, and offers Use Built-in only when it is the engine in use", async () => {
      mockApi([system(), broken()]);
      await act(() => { render(h(Engine, page()), root); });
      await settle();
      const row = must(root.querySelector('[data-engine="dev.mini.engine.chromium"]'));
      expect(must(row.querySelector('[data-testid="engine-start-problem"]')).textContent).toContain(`Chromium could not start. ${refusal}`);
      expect([...row.querySelectorAll("button")].map((b) => b.textContent)).toContain("Try again");
      expect([...row.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Use Built-in");
      expect(root.querySelector('[data-testid="engine-current-problem"]')).toBeNull();
      // Selected and broken: the card for the engine in use says it, with both ways out.
      mockApi([system({ current: undefined }), broken({ current: true })]);
      await act(() => { render(null, root); });
      await act(() => { render(h(Engine, page()), root); });
      await settle();
      const now = must(root.querySelector('[data-testid="engine-current-problem"]'));
      expect(now.textContent).toContain("Chromium is selected, but it cannot start.");
      expect(now.textContent).toContain(refusal);
      expect(must(root.querySelector('[data-testid="engine-current"]')).textContent).toContain("Cannot start");
      expect([...now.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Try again", "Use Built-in"]);
    });

    it("Try again starts the engine through the host and reloads the list; a failure shows the host's reason", async () => {
      mockApi([system(), broken()]);
      const check = vi.spyOn(api, "checkEngine").mockRejectedValue(new Error(refusal));
      const toast = vi.fn();
      await act(() => { render(h(Engine, page(toast)), root); });
      await settle();
      await click(button("Try again"));
      await settle();
      expect(check).toHaveBeenCalledWith("dev.mini.engine.chromium");
      expect(text()).toContain(refusal);
      expect(toast).not.toHaveBeenCalled();
      // It works this time: the host clears the reason, the list shows no problem, and the person is told.
      check.mockResolvedValue({ id: "dev.mini.engine.chromium", ok: true, product: "Chrome/157" });
      vi.mocked(api.engines).mockResolvedValue([system(), chromium({ downloaded: true, startError: null })]);
      await click(button("Try again"));
      await settle();
      expect(toast).toHaveBeenCalledWith("Chromium started");
      expect(root.querySelector('[data-testid="engine-start-problem"]')).toBeNull();
    });

    it("Use Built-in switches back without carrying cookies out of the engine that cannot run", async () => {
      mockApi([system({ current: undefined }), broken({ current: true })]);
      const sw = vi.spyOn(api, "switchEngine").mockResolvedValue({ cookies: { moved: 0, skipped: 0 }, notMoved: [], warnings: [] });
      const toast = vi.fn();
      await act(() => { render(h(Engine, page(toast)), root); });
      await settle();
      await click([...root.querySelectorAll('[data-testid="engine-current-problem"] button')].find((b) => b.textContent === "Use Built-in"));
      await settle();
      expect(sw).toHaveBeenCalledWith("system", false);
      expect(toast).toHaveBeenCalledWith("Using Built-in");
    });

    it("a switch the host refuses because the engine would not start stays open with the reason", async () => {
      mockApi([system(), chromium({ downloaded: true })]);
      vi.spyOn(api, "switchEngine").mockRejectedValue(new Error(`Mini did not switch: ${refusal}`));
      await act(() => { render(h(Engine, page()), root); });
      await settle();
      await click(button("Switch to Chromium"));
      await click([...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === "Switch to Chromium"));
      await settle();
      expect(must(document.querySelector('[role="dialog"]')).textContent).toContain(`Mini did not switch: ${refusal}`);
    });

    it("shows nothing for an engine that is not downloaded, not available, or built in", async () => {
      mockApi([system({ startError: { message: "x" } }), chromium({ downloaded: false, startError: { message: "old" } }), chromium({ id: "b", available: false, reason: "no", downloaded: true, startError: { message: "old" } })]);
      await act(() => { render(h(Engine, page()), root); });
      await settle();
      expect(root.querySelector('[data-testid="engine-start-problem"]')).toBeNull();
    });
  });

  it("greys out an engine this computer cannot run and says why", async () => {
    mockApi([system(), chromium({ available: false, reason: "Chromium is not built for this computer yet." })]);
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    const row = must(root.querySelector('[data-engine="dev.mini.engine.chromium"]'));
    expect(row.getAttribute("data-status")).toBe("unavailable");
    expect(row.textContent).toContain("Chromium is not built for this computer yet.");
    expect(row.textContent).not.toContain("Switch to");
  });

  it("leaves the ask option out while Built-in is the only engine here, unless a search asks for it or it was turned off", async () => {
    const ask = () => root.querySelector('[data-setting="engine-ask"]');
    mockApi([system(), chromium()]);
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    expect(ask()).toBeNull();
    let stop = () => {};
    await act(() => { stop = focusSettingSoon("engine-ask", root, { every: 5 }); });
    await settle();
    stop();
    expect(ask()).not.toBeNull();
  });

  it("saves the ask option into the Browser's settings", async () => {
    mockApi([system(), { ...chromium(), id: "dev.mini.engine.webkit", family: "webkit", label: "WebKit", downloaded: true }], { browser: { searchEngine: "google" } });
    // The option is the Browser's own setting: it can only be changed while the Browser is installed.
    const before = apps.value;
    apps.value = [...before, { id: "dev.mini.browser", name: "Browser", enabled: true } as unknown as (typeof before)[number]];
    try {
      await act(() => { render(h(Engine, page()), root); });
      await settle();
      await click(root.querySelector('[role="switch"]') as HTMLElement);
      await settle();
      expect(api.saveSettings).toHaveBeenCalledWith("dev.mini.browser", { searchEngine: "google", askBeforeEngineSwitch: false });
    } finally { apps.value = before; }
  });

  it("explains a listing failure instead of showing an empty page", async () => {
    vi.spyOn(api, "engines").mockRejectedValue(new Error("not found"));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "settings").mockResolvedValue({});
    await act(() => { render(h(Engine, page()), root); });
    await settle();
    expect(text()).toContain("Mini cannot list the engines");
  });
});

describe("rows and cards", () => {
  const props = { busy: false, onDownload: vi.fn(), onStop: vi.fn(), onSwitch: vi.fn(), onRemove: vi.fn(), onGet: vi.fn() };
  it("offers Get from Library for a pack that is not installed", async () => {
    await act(() => { render(h(EngineRow, { ...props, e: chromium({ installed: false }), status: "not-installed" }), root); });
    await click(button("Get from Library"));
    expect(props.onGet).toHaveBeenCalled();
  });
  it("offers remove for a downloaded pack only in the menu", async () => {
    await act(() => { render(h(EngineRow, { ...props, e: chromium({ downloaded: true }), status: "ready" }), root); });
    expect(button("Switch to Chromium")).toBeDefined();
    expect(root.querySelector('button[aria-label="Chromium options"]')).not.toBeNull();
  });
  it("shows no actions on the engine in use", async () => {
    await act(() => { render(h(EngineRow, { ...props, e: system(), status: "current" }), root); });
    expect(root.querySelectorAll("button")).toHaveLength(0);
    expect(text()).toContain("Default");
  });
  it("renders a first-run card greyed out with its reason and ignores clicks", async () => {
    const [, card] = onboardingCards([system(), chromium({ available: false, reason: "Not offered on this computer." })], "mac");
    const pick = vi.fn();
    await act(() => { render(h(EngineChoice, { card: must(card), selected: false, onPick: pick }), root); });
    const b = must(root.querySelector("button"));
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(text()).toContain("Not offered on this computer.");
    await click(b);
    expect(pick).not.toHaveBeenCalled();
  });
  it("renders the switch sheet", async () => {
    const onConfirm = vi.fn();
    await act(() => { render(h(SwitchDialog, { from: system(), to: chromium({ downloaded: true }), busy: false, onClose: vi.fn(), onConfirm }), root); });
    await click([...document.querySelectorAll("button")].find((b) => b.textContent === "Switch to Chromium"));
    expect(onConfirm).toHaveBeenCalled();
  });
});

describe("first-run step: How should Mini browse?", () => {
  const ctx = () => ({ start: "me" as const, next: vi.fn(), back: vi.fn(), toast: vi.fn(), navigate: vi.fn(), info: { index: 3, total: 5 } });

  it("lists Built-in as the recommended default with 0 MB, and Chromium with its size", async () => {
    mockApi([system(), chromium()]);
    await act(() => { render(h(BrowserEngine, ctx()), root); });
    await settle();
    expect(text()).toContain("How should Mini browse?");
    const cards = [...root.querySelectorAll('[role="radio"]')];
    expect(cards.map((c) => c.getAttribute("data-engine"))).toEqual(["system", "dev.mini.engine.chromium"]);
    expect(must(cards[0]).getAttribute("aria-checked")).toBe("true");
    expect(must(cards[0]).textContent).toContain("Built-in · WebKit (Safari's engine)");
    expect(must(cards[0]).textContent).toContain("Recommended");
    expect(must(cards[0]).textContent).toContain("0 MB");
    expect(must(cards[1]).textContent).toContain("203 MB");
    expect(must(cards[1]).textContent).toContain("Downloads in the background");
    expect(must(cards[1]).textContent).toContain("Chrome extensions, DevTools");
    expect(must(cards[1]).textContent).toContain("Chromium · developer preview");
    expect(must(cards[1]).textContent).toContain("A testing build (Chrome for Testing); updates come through Mini.");
    expect(must(cards[0]).textContent).not.toContain("Chrome for Testing");
    expect(button("Continue")).toBeDefined();
  });

  it("continues with Built-in without touching the host", async () => {
    mockApi([system(), chromium()]);
    const c = ctx();
    const dl = vi.spyOn(api, "downloadEngine");
    await act(() => { render(h(BrowserEngine, c), root); });
    await settle();
    await click(button("Continue"));
    await settle();
    expect(c.next).toHaveBeenCalled();
    expect(dl).not.toHaveBeenCalled();
  });

  it("uses the latest engine selection and runs one Continue action before repaint", async () => {
    mockApi([system(), chromium()]);
    const c = ctx();
    const download = vi.spyOn(api,"downloadEngine").mockResolvedValue({});
    await act(() => render(h(BrowserEngine,c),root));
    await settle();
    const choice = root.querySelector<HTMLButtonElement>('[data-engine="dev.mini.engine.chromium"]');
    if (!choice) throw new Error("Missing Chromium engine choice");
    const go = button("Continue");
    await act(() => { choice.click(); go.click(); go.click(); });
    await settle();
    expect(download).toHaveBeenCalledExactlyOnceWith("dev.mini.engine.chromium");
    expect(c.next).toHaveBeenCalledTimes(1);
  });

  it("keeps a prepared engine review on the pack that requested it", async () => {
    const c = ctx();
    vi.spyOn(api,"engines").mockResolvedValueOnce([system(),chromium({ installed:false })]).mockResolvedValue([system(),chromium({ downloaded:true })]);
    vi.spyOn(api,"catalog").mockResolvedValue([{ packageId:"dev.mini.engine.chromium", version:"0.2.0", name:"Chromium", publisher:"Mini", source:"local" } as never]);
    vi.spyOn(api,"install").mockResolvedValue({ status:"review", review:{ reviewId:"engine-review", app:{ id:"dev.mini.engine.chromium", name:"Chromium", version:"0.2.0", publisher:"Mini" }, scope:{ kind:"user" }, capabilities:[] } } as never);
    const confirm = vi.spyOn(api,"confirmInstall").mockResolvedValue({ status:"installed" } as never);
    const sw = vi.spyOn(api,"switchEngine").mockResolvedValue({ cookies:{ moved:0,skipped:0 },notMoved:[],warnings:[] });
    const download = vi.spyOn(api,"downloadEngine").mockResolvedValue({});
    await act(() => render(h(BrowserEngine,c),root));
    await settle();
    await click(root.querySelector('[data-engine="dev.mini.engine.chromium"]') ?? undefined);
    await click(button("Download Chromium and continue"));
    await settle();
    await click(root.querySelector('[data-engine="system"]') ?? undefined);
    await click([...document.querySelectorAll("button")].find(b=>b.textContent==="Install and allow"));
    await settle();
    expect(confirm).toHaveBeenCalledExactlyOnceWith("engine-review",[]);
    expect(sw).toHaveBeenCalledExactlyOnceWith("dev.mini.engine.chromium",false);
    expect(download).not.toHaveBeenCalled();
  });

  it("picking Chromium starts the download and continues", async () => {
    mockApi([system(), chromium()]);
    const c = ctx();
    const dl = vi.spyOn(api, "downloadEngine").mockResolvedValue({});
    await act(() => { render(h(BrowserEngine, c), root); });
    await settle();
    await click(root.querySelector('[data-engine="dev.mini.engine.chromium"]') ?? undefined);
    expect(button("Download Chromium and continue")).toBeDefined();
    await click(button("Download Chromium and continue"));
    await settle();
    expect(dl).toHaveBeenCalledWith("dev.mini.engine.chromium");
    expect(c.next).toHaveBeenCalled();
    expect(must(c.toast.mock.calls[0])[0]).toContain("Downloading Chromium in the background");
  });

  it("installs a pack the catalog offers, then switches at once when the host already has the engine, without downloading", async () => {
    const eng = vi.spyOn(api, "engines").mockResolvedValueOnce([system(), chromium({ installed: false, downloaded: false, downloadBytes: undefined })]).mockResolvedValue([system(), chromium({ downloaded: true })]);
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "catalog").mockResolvedValue([{ packageId: "dev.mini.engine.chromium", version: "0.2.0", name: "Chromium", publisher: "Mini", description: "", category: "browser", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local" } as never]);
    vi.spyOn(api, "install").mockResolvedValue({ status: "installed" } as never);
    const sw = vi.spyOn(api, "switchEngine").mockResolvedValue({ cookies: { moved: 0, skipped: 0 }, notMoved: [], warnings: [] });
    const dl = vi.spyOn(api, "downloadEngine").mockResolvedValue({});
    const c = ctx();
    await act(() => { render(h(BrowserEngine, c), root); });
    await settle();
    expect(must(root.querySelector('[data-engine="dev.mini.engine.chromium"]')).textContent).toContain("about 200 MB");
    await click(root.querySelector('[data-engine="dev.mini.engine.chromium"]') ?? undefined);
    await click(button("Download Chromium and continue"));
    await settle();
    expect(eng).toHaveBeenCalledTimes(2);
    expect(sw).toHaveBeenCalledWith("dev.mini.engine.chromium", false);
    expect(dl).not.toHaveBeenCalled();
    expect(c.next).toHaveBeenCalled();
  });

  it("keeps an unavailable Chromium unpickable and shows the reason", async () => {
    mockApi([system(), chromium({ available: false, reason: "Chromium needs a 64-bit computer." })]);
    const c = ctx();
    await act(() => { render(h(BrowserEngine, c), root); });
    await settle();
    await click(root.querySelector('[data-engine="dev.mini.engine.chromium"]') ?? undefined);
    expect(text()).toContain("Chromium needs a 64-bit computer.");
    expect(must(root.querySelector('[data-engine="system"]')).getAttribute("aria-checked")).toBe("true");
  });

  it("shows WebKit only when it is offered", async () => {
    const webkit: EngineInfo = { id: "dev.mini.engine.webkit", family: "webkit", label: "WebKit", builtIn: false, installed: false, downloaded: false, downloadBytes: 65 * MB, available: true, features: {} };
    mockApi([system({ family: "chromium" }), webkit, chromium()]);
    vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
    await act(() => { render(h(BrowserEngine, ctx()), root); });
    await settle();
    expect([...root.querySelectorAll('[role="radio"]')].map((c) => c.getAttribute("data-engine"))).toEqual(["system", "dev.mini.engine.webkit", "dev.mini.engine.chromium"]);
    expect(must(root.querySelector('[data-engine="system"]')).textContent).toContain("WebView2");
  });
});

it.each([
  { case: "a new unprobed pack", features: { drm: [], drmProbed: false }, copy: "not checked yet" },
  { case: "a probe found no keys", features: { drm: [], drmProbed: true }, copy: "no" },
  { case: "a probe reported one key", features: { drm: ["com.widevine.alpha"], drmProbed: true }, copy: "com.widevine.alpha" },
  { case: "the older host did not report DRM", features: {}, copy: "not known" },
  { case: "the pack says it is not checked", features: { drm: ["com.widevine.alpha"], drmProbed: false }, copy: "not checked yet" },
])("labels DRM reports without promising protected playback when $case", async ({ features, copy }) => {
  vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
  const rows = normalizeEngines({ current: "system", engines: [
    system({ label: "System", features: { drm: [] } }),
    chromium({ features, downloaded: true }),
  ] });
  const onPress = vi.fn();
  const controls = { busy: false, onDownload: onPress, onStop: onPress, onSwitch: onPress, onRemove: onPress, onGet: onPress };
  await act(() => { render(h("div", null,
    h(EngineRow, { ...controls, e: must(rows[0]), status: "current" }),
    h(EngineRow, { ...controls, e: must(rows[1]), status: "ready" }),
  ), root); });
  const builtIn = must(root.querySelector('[data-engine="system"]'));
  const pack = must(root.querySelector('[data-engine="dev.mini.engine.chromium"]'));
  expect(builtIn.textContent).toContain("Built-in · WebKit (GTK)");
  expect(pack.textContent).toContain(`DRM video: ${copy}`);
  expect(builtIn.textContent).toContain("DRM video: no");
  expect(text()).not.toContain("Protected video plays in Built-in");
  expect(pack.getAttribute("data-status")).toBe("ready");
  expect(onPress).not.toHaveBeenCalled();
});
