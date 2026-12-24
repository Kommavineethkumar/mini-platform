// @vitest-environment happy-dom
// Settings › Browser engine, rendered: Engine per site (ENG-07) and the old-engine warning on the row and in the switch dialog (ENG-08).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { EngineInfo, ShellApp } from "../../api/client";
import { api } from "../../api/client";
import { apps } from "../../state/store";
import { ASK_KEY, BROWSER_APP } from "./engineLogic";
import { Engine, SwitchDialog } from "./engine";
import type { SiteRulesIo } from "./engineSites";
import { labEngineSites } from "../../state/labSignals";
import { recentUpdates, updateFailures, updateOffers, updatingApps } from "../../state/updates";
import { parseOffers } from "../../state/updatesModel";

const MB = 1024 * 1024;
const system = (o: Partial<EngineInfo> = {}): EngineInfo => ({ id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true, features: { devtools: true }, ...o });
const chromium = (o: Partial<EngineInfo> = {}): EngineInfo => ({ id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, version: "157.0.8103.38", diskBytes: 400 * MB, available: true, features: { extensions: "chrome", devtools: true }, ...o });
const WARN = "This engine is 23 days behind Chrome's security updates. Update it when a new version is out.";
const REFUSED = "This engine is 44 days behind Chrome's security updates, so Mini will not start it. Use Built-in, or update the engine.";

const browserApp = (enabled = true) => ({ id: BROWSER_APP, enabled, manifest: { name: "Browser" } } as ShellApp);

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  apps.value = [browserApp()];
  labEngineSites.value = true;
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.stubGlobal("navigator", { ...navigator, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
});
afterEach(() => { labEngineSites.value = false; updateOffers.value = {}; updateFailures.value = {}; recentUpdates.value = {}; updatingApps.value = new Set(); render(null, root); root.remove(); apps.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

// Settings loads the engines first, then the site rules: let both rounds of effects run.
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const buttonIn = (el: ParentNode, label: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
/** The one element `sel` names under `in_` (fails the test when there is none). */
const one = (in_: ParentNode, sel: string): Element => { const el = in_.querySelector(sel); if (!el) throw new Error(`nothing matches ${sel}`); return el; };
const click = async (el: Element | undefined) => { expect(el).toBeDefined(); await act(() => { (el as HTMLElement).click(); }); };

function mockApi(list: EngineInfo[]) {
  vi.spyOn(api, "engines").mockResolvedValue(list);
  vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "saveSettings").mockResolvedValue(undefined as never);
}

/** The Browser's kv as the host keeps it, with compare-and-swap. */
function store(start: Record<string, string> | undefined) {
  let value: unknown = start;
  const io: SiteRulesIo & { value(): unknown } = {
    value: () => value,
    get: vi.fn(async () => value),
    swap: vi.fn(async (expected, next) => {
      if (JSON.stringify(expected) !== JSON.stringify(value)) return false;
      value = next;
      return true;
    }),
    set: vi.fn(async (next) => { value = next; }),
  };
  return io;
}

const page = (o: Record<string, unknown> = {}) => ({ toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn(), params: {}, ...o });

describe("Engine per site (ENG-07)", () => {
  it("does not request settings or rules for a missing Browser, and loads them on install", async () => {
    apps.value = [];
    mockApi([system(), chromium()]);
    const io = store({ "meet.example": "system" });
    await act(() => { render(h(Engine, page({ siteRulesIo: io })), root); });
    await settle();
    expect(api.settings).not.toHaveBeenCalled();
    expect(io.get).not.toHaveBeenCalled();
    expect(one(root, '[data-setting="engine-ask"] [role="switch"]').hasAttribute("disabled")).toBe(true);
    expect(one(root, '[data-setting="engine-sites"]').textContent).toContain("The Browser is not installed");

    await act(() => { apps.value = [browserApp()]; });
    await settle();
    expect(api.settings).toHaveBeenCalledWith(BROWSER_APP);
    expect(root.querySelector('[data-site-rule="meet.example"]')).not.toBeNull();
  });

  it("keeps the disabled Browser's preference editable without asking for access to its site rules", async () => {
    apps.value = [browserApp(false)];
    mockApi([system()]);
    vi.mocked(api.settings).mockResolvedValue({ [ASK_KEY]: false });
    const io = store({});
    await act(() => { render(h(Engine, page({ siteRulesIo: io })), root); });
    await settle();
    expect(io.get).not.toHaveBeenCalled();
    expect(one(root, '[data-setting="engine-sites"]').textContent).toContain("The Browser is turned off");
    const ask = one(root, '[data-setting="engine-ask"] [role="switch"]');
    expect(ask.getAttribute("aria-checked")).toBe("false");
    await click(ask);
    expect(api.saveSettings).toHaveBeenCalledWith(BROWSER_APP, { [ASK_KEY]: true });
  });

  it("shows no site list, and reads nothing from the Browser, while the lab is off", async () => {
    labEngineSites.value = false;
    mockApi([system(), chromium()]);
    const io = store({ "meet.example": "system" });
    const read = vi.spyOn(io, "get");
    await act(() => { render(h(Engine, page({ siteRulesIo: io })), root); });
    await settle();
    expect(root.querySelector('[data-testid="engine-sites"]')).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("lists every site rule with its engine, and removes one in the Browser's store", async () => {
    mockApi([system(), chromium()]);
    const io = store({ "meet.example": "system", "harbourline.example": "dev.mini.engine.chromium" });
    const p = page({ siteRulesIo: io });
    await act(() => { render(h(Engine, p), root); });
    await settle();
    const group = one(root, '[data-testid="engine-sites"]');
    expect(group.textContent).toContain("Engine per site");
    const rows = [...group.querySelectorAll("[data-site-rule]")];
    expect(rows.map((r) => r.getAttribute("data-site-rule"))).toEqual(["harbourline.example", "meet.example"]);
    expect(rows[0]?.textContent).toContain("Opens in Chromium");
    expect(rows[1]?.textContent).toContain("Opens in Built-in");

    await click(buttonIn(group, "Remove the rule for harbourline.example"));
    await settle();
    expect(io.value()).toEqual({ "meet.example": "system" });
    expect([...root.querySelectorAll("[data-site-rule]")].map((r) => r.getAttribute("data-site-rule"))).toEqual(["meet.example"]);
    expect(p.toast).toHaveBeenCalledWith("harbourline.example opens in the default engine again");
  });

  it("shows one plain line when there are no rules, and after the last one is removed", async () => {
    mockApi([system(), chromium()]);
    await act(() => { render(h(Engine, page({ siteRulesIo: store(undefined) })), root); });
    await settle();
    expect(one(root, '[data-testid="engine-sites-empty"]').textContent).toContain("No site has its own engine.");

    render(null, root);
    const io = store({ "a.example": "dev.mini.engine.chromium" });
    await act(() => { render(h(Engine, page({ siteRulesIo: io })), root); });
    await settle();
    await click(buttonIn(root, "Remove the rule for a.example"));
    await settle();
    expect(io.value()).toEqual({});
    expect(root.querySelector('[data-testid="engine-sites-empty"]')).not.toBeNull();
  });

  it("keeps a rule for an engine that is gone, so it can still be removed", async () => {
    mockApi([system()]);
    await act(() => { render(h(Engine, page({ siteRulesIo: store({ "old.example": "dev.mini.engine.chromium" }) })), root); });
    await settle();
    expect(one(root, '[data-site-rule="old.example"]').textContent).toContain("which is not on this computer any more");
  });

  it("says when the Browser's rules cannot be read, and tries again", async () => {
    mockApi([system(), chromium()]);
    const io = store({ "a.example": "system" });
    (io.get as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("That app is not installed."));
    await act(() => { render(h(Engine, page({ siteRulesIo: io })), root); });
    await settle();
    const group = one(root, '[data-testid="engine-sites"]');
    expect(group.textContent).toContain("The Browser's site rules could not be read.");
    await click(buttonIn(group, "Try again"));
    await settle();
    expect(root.querySelector('[data-site-rule="a.example"]')).not.toBeNull();
  });

  it("shows a removal that failed and keeps the rule listed", async () => {
    mockApi([system(), chromium()]);
    const io = store({ "a.example": "system" });
    (io.swap as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("Storage is busy."));
    await act(() => { render(h(Engine, page({ siteRulesIo: io })), root); });
    await settle();
    await click(buttonIn(root, "Remove the rule for a.example"));
    await settle();
    expect(root.querySelector('[data-site-rule="a.example"]')).not.toBeNull();
    expect(one(root, '[data-testid="engine-sites"]').textContent).toContain("Storage is busy.");
  });
});

describe("an old engine pack (ENG-08)", () => {
  it("says on the row how far behind it is, in the host's words, with a way to check for updates", async () => {
    mockApi([system(), chromium({ stale: "warn", staleDays: 23, warning: WARN })]);
    const p = page({ siteRulesIo: store(undefined) });
    await act(() => { render(h(Engine, p), root); });
    await settle();
    const row = one(root, '[data-engine="dev.mini.engine.chromium"]');
    expect(row.getAttribute("data-status")).toBe("ready");
    expect(one(row, '[data-testid="engine-stale-pill"]').textContent).toBe("23 days behind");
    const banner = one(row, '[data-testid="engine-stale"]');
    expect(banner.getAttribute("data-stale")).toBe("warn");
    expect(banner.textContent).toContain(WARN);
    expect(banner.textContent).toContain("Mini stops starting an engine more than 42 days behind.");
    expect(banner.textContent).toContain("Check for updates.");
    expect(banner.textContent).not.toContain("Library");
    expect(buttonIn(row, "Switch to Chromium")).toBeDefined();
    expect(buttonIn(banner, "See updates")).toBeUndefined();
    expect(buttonIn(banner, "Update engine")).toBeUndefined();
    await click(buttonIn(banner, "Check for updates"));
    expect(p.navigate).not.toHaveBeenCalled();
  });

  it("keeps the Check for updates button focusable while it checks, so keyboard focus is not lost", async () => {
    mockApi([system(), chromium({ stale: "warn", staleDays: 23, warning: WARN })]);
    let finish: (v: { updates: [] }) => void = () => {};
    const asked = vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    await act(() => { render(h(Engine, page({ siteRulesIo: store(undefined) })), root); });
    await settle();
    asked.mockClear();
    asked.mockImplementation(() => new Promise((r) => { finish = r as typeof finish; }));
    const banner = one(root, '[data-testid="engine-stale"]');
    const btn = buttonIn(banner, "Check for updates") as HTMLButtonElement;
    btn.focus();
    await click(btn);
    const busy = buttonIn(banner, "Checking…") as HTMLButtonElement;
    expect(busy).toBe(btn);
    expect(busy.disabled).toBe(false);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(busy);
    await click(busy);
    expect(asked).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ updates: [] }); });
    await settle();
    expect(document.activeElement).toBe(buttonIn(banner, "Check for updates"));
  });

  it("puts the stale warning's buttons below its text, not in a narrow column beside it", async () => {
    mockApi([system(), chromium({ stale: "warn", staleDays: 23, warning: WARN })]);
    await act(() => { render(h(Engine, page({ siteRulesIo: store(undefined) })), root); });
    await settle();
    const banner = one(root, '[data-testid="engine-stale"]');
    expect(banner.querySelector(".mini-banner-actions")).toBeNull();
    expect(one(banner, '[data-testid="engine-stale-actions"]').contains(buttonIn(banner, "Check for updates") as Node)).toBe(true);
    // The text is a live region: the buttons inside it must not make a change to "Checking…" re-read the whole warning.
    expect(one(banner, '[data-testid="engine-stale-actions"]').getAttribute("aria-live")).toBe("off");
  });

  it("marks the default engine when it is behind", async () => {
    mockApi([system(), chromium({ current: true, stale: "warn", staleDays: 30, warning: WARN })]);
    await act(() => { render(h(Engine, page({ siteRulesIo: store(undefined) })), root); });
    await settle();
    expect(one(root, '[data-testid="engine-current"]').textContent).toContain("Update soon");
  });

  it("shows a refused engine as the host reports it, with no second grey reason", async () => {
    mockApi([system(), chromium({ available: false, reason: REFUSED, stale: "refused", staleDays: 44, warning: REFUSED })]);
    await act(() => { render(h(Engine, page({ siteRulesIo: store(undefined) })), root); });
    await settle();
    const row = one(root, '[data-engine="dev.mini.engine.chromium"]');
    expect(row.getAttribute("data-status")).toBe("unavailable");
    expect(one(row, '[data-testid="engine-stale-pill"]').textContent).toBe("Refused · 44 days behind");
    expect(row.textContent).not.toContain("Not available");
    const banner = one(row, '[data-testid="engine-stale"]');
    expect(banner.getAttribute("data-stale")).toBe("refused");
    expect((row.textContent ?? "").split(REFUSED).length - 1).toBe(1);
    expect(buttonIn(row, "Switch to Chromium")).toBeUndefined();
    expect(root.querySelector('[data-testid="engine-current-stale"]')).toBeNull();
  });

  it("offers Built-in when the refused engine is the default", async () => {
    mockApi([system(), chromium({ current: true, available: false, reason: REFUSED, stale: "refused", staleDays: 44, warning: REFUSED })]);
    const sw = vi.spyOn(api, "switchEngine").mockResolvedValue({ cookies: { moved: 0, skipped: 0 }, notMoved: [], warnings: [] });
    const p = page({ siteRulesIo: store(undefined) });
    await act(() => { render(h(Engine, p), root); });
    await settle();
    expect(one(root, '[data-testid="engine-current"]').textContent).toContain("Refused");
    const card = one(root, '[data-testid="engine-current-stale"]');
    expect(card.textContent).toContain("Chromium is the default, but Mini will not start it.");
    expect(card.textContent).toContain(REFUSED);
    await click(buttonIn(card, "Use Built-in"));
    await settle();
    expect(sw).toHaveBeenCalledWith("system", false);
    expect(p.toast).toHaveBeenCalledWith("Using Built-in");
  });

  it("says it in the switch dialog too", async () => {
    await act(() => { render(h(SwitchDialog, { from: system(), to: chromium({ stale: "warn", staleDays: 23, warning: WARN }), busy: false, onClose: vi.fn(), onConfirm: vi.fn() }), root); });
    const note = one(document, '[data-testid="switch-stale"]');
    expect(note.textContent).toContain(WARN);
    expect(note.textContent).toContain("Look for an update in Library › Updates.");
  });

  it("adds nothing to the dialog for an engine the host says nothing about", async () => {
    await act(() => { render(h(SwitchDialog, { from: system(), to: chromium(), busy: false, onClose: vi.fn(), onConfirm: vi.fn() }), root); });
    expect(document.querySelector('[data-testid="switch-stale"]')).toBeNull();
  });
});

const PACK = "dev.mini.engine.chromium";
const wire = (o: Record<string, unknown> = {}) => ({ appId: PACK, name: "Chromium", installedVersion: "157.0.8103.38", version: "158.0.1.0", source: "https://example.test/chromium.zip", sha256: "abc", permissionsAdded: [], policy: { value: "click", locked: false }, ...o });
const stale = () => chromium({ stale: "warn", staleDays: 23, warning: WARN });
const rowOf = () => one(root, `[data-engine="${PACK}"]`);

async function open(list: EngineInfo[], offers: Record<string, unknown>[] = []) {
  mockApi(list);
  vi.spyOn(api, "updates").mockResolvedValue({ updates: offers } as never);
  const p = page({ siteRulesIo: store(undefined) });
  await act(() => { render(h(Engine, p), root); });
  await settle();
  return p;
}

describe("updating an engine pack from its row (engine-pack-updates)", () => {
  it("installs the offered version, then downloads it, in that order", async () => {
    const calls: string[] = [];
    const up = vi.spyOn(api, "updateApp").mockImplementation(async () => { calls.push("install"); return { status: "updated", app: {} } as never; });
    const dl = vi.spyOn(api, "downloadEngine").mockImplementation(async () => { calls.push("download"); return undefined; });
    await open([system(), stale()], [wire()]);
    expect(rowOf().textContent).toContain("A newer version is available");
    await click(buttonIn(one(rowOf(), '[data-testid="engine-stale"]'), "Update engine"));
    await settle();
    expect(up).toHaveBeenCalledWith(PACK, { version: "158.0.1.0", expectedSource: "https://example.test/chromium.zip", expectedSha256: "abc" });
    expect(dl).toHaveBeenCalledWith(PACK);
    expect(calls).toEqual(["install", "download"]);
  });

  it("offers the update on an engine that is current too", async () => {
    await open([system(), chromium()], [wire()]);
    expect(root.querySelector('[data-testid="engine-stale"]')).toBeNull();
    expect(rowOf().textContent).toContain("A newer version is available");
    expect(buttonIn(rowOf(), "Update engine")).toBeDefined();
    expect(buttonIn(rowOf(), "Check for updates")).toBeUndefined();
  });

  it("shows no update controls for an engine that is current and has nothing on offer", async () => {
    await open([system(), chromium()]);
    expect(buttonIn(root, "Update engine")).toBeUndefined();
    expect(buttonIn(root, "Check for updates")).toBeUndefined();
  });

  it("never shows them on Built-in", async () => {
    await open([system({ stale: "warn", staleDays: 30, warning: WARN }), chromium()], [wire({ appId: "system" })]);
    expect(buttonIn(one(root, '[data-engine="system"]'), "Update engine")).toBeUndefined();
    expect(buttonIn(one(root, '[data-engine="system"]'), "Check for updates")).toBeUndefined();
  });

  it("says why when the install fails, and does not download", async () => {
    vi.spyOn(api, "updateApp").mockRejectedValue(new Error("The download did not match what the catalogue promised."));
    const dl = vi.spyOn(api, "downloadEngine").mockResolvedValue(undefined);
    await open([system(), stale()], [wire()]);
    await click(buttonIn(rowOf(), "Update engine"));
    await settle();
    expect(dl).not.toHaveBeenCalled();
    expect(rowOf().textContent).toContain("The download did not match what the catalogue promised.");
    expect(buttonIn(rowOf(), "Try again")).toBeDefined();
  });

  it("leaves the download to the review when the new version asks for more access", async () => {
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "review", review: { reviewId: "r1" } } as never);
    const dl = vi.spyOn(api, "downloadEngine").mockResolvedValue(undefined);
    await open([system(), stale()], [wire({ permissionsAdded: [{ kind: "network" }] })]);
    await click(buttonIn(rowOf(), "Update engine"));
    await settle();
    expect(dl).not.toHaveBeenCalled();
  });

  it("says when the version is installed but the download stopped, and lets the person try again", async () => {
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} } as never);
    const dl = vi.spyOn(api, "downloadEngine").mockRejectedValueOnce(new Error("Disk is full.")).mockResolvedValue(undefined);
    await open([system(), stale()], [wire()]);
    await click(buttonIn(rowOf(), "Update engine"));
    await settle();
    expect(dl).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("Disk is full.");
  });

  it("is quiet and has no button when the organisation turned updates off", async () => {
    await open([system(), stale()], [wire({ policy: { value: "off", locked: true } })]);
    expect(buttonIn(rowOf(), "Update engine")).toBeUndefined();
    expect(buttonIn(rowOf(), "Check for updates")).toBeUndefined();
    expect(rowOf().textContent).toContain("Your organisation has turned off updates for this engine.");
  });

  it("checks for updates on a stale pack with nothing on offer, and says when there is nothing", async () => {
    await open([system(), stale()]);
    await click(buttonIn(rowOf(), "Check for updates"));
    await settle();
    expect(rowOf().textContent).toContain("No newer version is out yet. Mini will keep looking.");
  });

  it("says it could not check when offline, and keeps the button", async () => {
    await open([system(), stale()]);
    vi.spyOn(api, "updates").mockRejectedValue(new Error("offline"));
    await click(buttonIn(rowOf(), "Check for updates"));
    await settle();
    expect(rowOf().textContent).toContain("Could not check. Try again when you’re online.");
    expect(buttonIn(rowOf(), "Check for updates")).toBeDefined();
  });

  it("turns Check for updates into Update engine when the check finds a version", async () => {
    await open([system(), stale()]);
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [wire()] } as never);
    await click(buttonIn(rowOf(), "Check for updates"));
    await settle();
    expect(buttonIn(rowOf(), "Update engine")).toBeDefined();
    expect(buttonIn(rowOf(), "Check for updates")).toBeUndefined();
  });

  it("puts the same button on the card for a refused default engine", async () => {
    await open([system(), chromium({ current: true, available: false, reason: REFUSED, stale: "refused", staleDays: 44, warning: REFUSED })], [wire()]);
    const card = one(root, '[data-testid="engine-current-stale"]');
    expect(buttonIn(card, "Update engine")).toBeDefined();
    expect(buttonIn(card, "See updates")).toBeUndefined();
    expect(card.textContent).toContain("Make Built-in the default, or update Chromium now.");
  });

  it("says the version is installed when it came in through the review and still needs its download", async () => {
    recentUpdates.value = { [PACK]: { from: "157.0.8103.38", to: "158.0.1.0", at: Date.now() } };
    await open([system(), chromium({ downloaded: false, version: "158.0.1.0" })]);
    expect(rowOf().textContent).toContain("Updated. Download the new version to use it.");
  });

  it("drops an old \"no newer version\" answer once an offer arrives", async () => {
    await open([system(), stale()]);
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] } as never);
    await click(buttonIn(rowOf(), "Check for updates"));
    await settle();
    expect(rowOf().textContent).toContain("No newer version is out yet.");
    updateOffers.value = parseOffers({ updates: [wire()] } as never);
    await settle();
    expect(rowOf().textContent).not.toContain("No newer version is out yet.");
    expect(buttonIn(rowOf(), "Update engine")).toBeDefined();
  });

  it("announces the answer of a check to a screen reader", async () => {
    await open([system(), stale()]);
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] } as never);
    await click(buttonIn(rowOf(), "Check for updates"));
    await settle();
    const note = one(rowOf(), '[data-testid="engine-update-note"]');
    expect(note.getAttribute("role")).toBe("status");
  });
});
