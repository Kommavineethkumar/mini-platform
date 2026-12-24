// @vitest-environment happy-dom
// Round one hundred and seventy-eight: where the keyboard lands after Restore access on the line about an area the map does not
// draw. Round one hundred and seventy-five's press took the line away once everything came back, and with it the button the
// keyboard was on, so the keyboard landed nowhere in particular. Now it lands on the map's group that holds the area that came back
// (never on its tile, whose press takes the access back), or, while the line is still shown, on its next button; a person who has
// moved on is left where they are. Nothing is restored, revoked or granted by where the keyboard goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings, landAfterRestore } from "./AppSettings";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { UNDRAWN_RESTORE_BUTTON } from "./areasNote";
import { api } from "../../api/client";
import { layout } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { resetPutBacksForTest } from "../common/touchPutBack";

const APP = "dev.mini.chatwatch";
const DAY = 86_400_000;
const fixture = (grants: unknown[] = []) => ({
  id: APP, version: "1.0.0", scope: { kind: "user" }, source: "local", sha256: "1", installedAt: 1, enabled: true, required: false,
  settings: {}, grants, uninstallReview: { keep: "k", purge: "p" },
  manifest: {
    id: APP, name: "Chat Watch", version: "1.0.0", publisher: { name: "Mini" }, actions: [], views: [], settings: [],
    capabilities: [{ id: "host.metrics", reason: "Shows how busy Mini is" }, { id: "channels.read", reason: "Counts connected chats" }, { id: "brand.new.area" }],
  },
}) as unknown as Awaited<ReturnType<typeof api.app>>;
const grantLine = (id: string, cap: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: `grant:${id}`, ref: { store: "grant", id }, source: "app", decision: "allow", who: { kind: "app", name: "Chat Watch", id: APP }, kind: "other",
  action: `cap:${cap}`, where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low",
  givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "revoked", revokedAt: Date.now() - DAY, ...o,
});
const held = (cap: string, id = "g1") => ({ id, capability: cap, decision: "allow", grantedBy: "request" });

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  resetLabsForTest();
  resetPutBacksForTest();
  layout.value = emptyLayout();
  root = document.createElement("div");
  document.body.append(root);
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.body.innerHTML = "";
  resetPutBacksForTest();
  resetLabsForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const mount = (areas: readonly string[], at: number, toast: (t: string) => void = () => {}) => act(async () => {
  render(h(AppSettings, { appId: APP, tree: undefined, onBack() {}, openApp() {}, toast, onGone() {}, focus: { section: "granted", at, areas }, openLedger() {} }), root);
});
const note = () => root.querySelector<HTMLElement>('[data-app-section="granted"] [data-testid="areas-note"]');
const tile = (cap: string) => root.querySelector<HTMLElement>(`[data-app-section="granted"] [data-cap="${cap}"]`);
const noteButton = (text: string) => [...(note()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === text);
const ready = () => vi.waitFor(() => expect(tile("host.metrics")).not.toBeNull());
// A keyboard press: the button holds the keyboard as it is pressed.
const press = (b: HTMLElement | undefined) => act(() => { b?.focus(); b?.click(); });

describe("where the keyboard lands after Restore access", () => {
  it("lands on the map's group holding the area that came back once the line goes, never on its tile", async () => {
    labTouch.value = true;
    const appSpy = vi.spyOn(api, "app").mockResolvedValue(fixture());
    const trust = vi.spyOn(api, "trust").mockResolvedValue({ lines: [grantLine("g1", "channels.read")] });
    const restore = vi.spyOn(api, "restoreTrust").mockResolvedValue({ line: grantLine("g1", "channels.read", { status: "active" }) as never });
    const revoke = vi.spyOn(api, "revokeGrant");
    await mount(["channels.read"], 1);
    await ready();
    await settle();
    // Opening the page moves nothing: the keyboard is not taken.
    expect(document.activeElement).toBe(document.body);
    appSpy.mockResolvedValue(fixture([held("channels.read")]));
    trust.mockResolvedValue({ lines: [grantLine("g1", "channels.read", { status: "active", revokedAt: undefined })] });
    await press(noteButton(UNDRAWN_RESTORE_BUTTON));
    await vi.waitFor(() => expect(tile("channels.read")).not.toBeNull());
    await settle();
    expect(note()).toBeNull();
    const group = tile("channels.read")?.closest<HTMLElement>(".cmap-area");
    expect(group).toBeTruthy();
    expect(document.activeElement).toBe(group);
    expect(document.activeElement).not.toBe(tile("channels.read"));
    // Not a Tab stop of its own: the map's tiles keep their one Tab stop.
    expect(group?.getAttribute("tabindex")).toBe("-1");
    expect(group?.getAttribute("role")).toBe("group");
    expect(restore).toHaveBeenCalledTimes(1);
    expect(revoke).not.toHaveBeenCalled();
  });

  it("leaves the keyboard where the person moved it while the restore was out", async () => {
    labTouch.value = true;
    const appSpy = vi.spyOn(api, "app").mockResolvedValue(fixture());
    vi.spyOn(api, "trust").mockResolvedValue({ lines: [grantLine("g1", "channels.read")] });
    let release: () => void = () => {};
    vi.spyOn(api, "restoreTrust").mockImplementation(() => new Promise((r) => { release = () => r({ line: grantLine("g1", "channels.read", { status: "active" }) as never }); }));
    await mount(["channels.read"], 2);
    await ready();
    await settle();
    appSpy.mockResolvedValue(fixture([held("channels.read")]));
    await press(noteButton(UNDRAWN_RESTORE_BUTTON));
    await settle();
    // The person moves on to another control on the page while it works.
    const other = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => !note()?.contains(b) && !b.closest("[data-cap]") && !b.disabled);
    expect(other).toBeTruthy();
    act(() => { other?.focus(); });
    await act(async () => { release(); });
    await vi.waitFor(() => expect(tile("channels.read")).not.toBeNull());
    await settle();
    expect(note()).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it("lands on Open the Trust ledger when the line stays but nothing more can be restored from it", async () => {
    labTouch.value = true;
    const appSpy = vi.spyOn(api, "app").mockResolvedValue(fixture());
    const trust = vi.spyOn(api, "trust").mockResolvedValue({ lines: [grantLine("g1", "channels.read"), grantLine("g2", "brand.new.area")] });
    vi.spyOn(api, "restoreTrust").mockImplementation(async (id: string) => {
      if (id === "grant:g2") throw Object.assign(new Error("expired_while_struck"), { detail: { reason: "expired_while_struck" } });
      return { line: grantLine("g1", "channels.read", { status: "active" }) as never };
    });
    await mount(["channels.read", "brand.new.area"], 3);
    await ready();
    await settle();
    appSpy.mockResolvedValue(fixture([held("channels.read")]));
    // Read again after the press: the first is held again and the second ended while struck, so Restore access goes.
    trust.mockResolvedValue({ lines: [grantLine("g1", "channels.read", { status: "active", revokedAt: undefined }), grantLine("g2", "brand.new.area", { expiresAt: Date.now() - 1 })] });
    const button = noteButton(UNDRAWN_RESTORE_BUTTON);
    await press(button);
    await settle();
    await settle();
    expect(note()).not.toBeNull();
    expect(noteButton(UNDRAWN_RESTORE_BUTTON)).toBeUndefined();
    expect(document.activeElement).toBe(noteButton("See what you've allowed"));
  });

  it("leaves the keyboard on Restore access when it is still offered after a refusal", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    vi.spyOn(api, "trust").mockResolvedValue({ lines: [grantLine("g1", "channels.read")] });
    vi.spyOn(api, "restoreTrust").mockRejectedValue(new Error("offline"));
    await mount(["channels.read"], 4);
    await ready();
    await settle();
    await press(noteButton(UNDRAWN_RESTORE_BUTTON));
    await settle();
    expect(document.activeElement).toBe(noteButton(UNDRAWN_RESTORE_BUTTON));
  });
});

describe("landAfterRestore", () => {
  const page = (inner: string) => { document.body.innerHTML = `<div data-app-section="granted">${inner}</div>`; };
  const map = '<section class="cmap"><div class="cmap-area" role="group"><div class="cmap-area-h">Other</div><ul><li><button data-cap="channels.read">Connected chats</button></li></ul></div></section>';

  it("takes the line's first button that can be pressed while the line is shown", () => {
    page(`<div data-areas-note><button disabled>Restoring…</button><button>See what you've allowed</button></div>${map}`);
    const to = landAfterRestore(document, ["channels.read"]);
    expect(to?.textContent).toBe("See what you've allowed");
    expect(document.activeElement).toBe(to);
  });

  it("takes the group holding the first area that came back once the line has gone, never its tile", () => {
    page(map);
    const to = landAfterRestore(document, ["not.drawn", "channels.read"]);
    expect(to?.classList.contains("cmap-area")).toBe(true);
    expect(to?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(to);
    expect(document.activeElement?.hasAttribute("data-cap")).toBe(false);
  });

  it("leaves the keyboard alone when something holds it, or when there is nowhere to land", () => {
    page(`${map}<input id="elsewhere">`);
    const elsewhere = document.getElementById("elsewhere");
    elsewhere?.focus();
    expect(landAfterRestore(document, ["channels.read"])).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    page(map);
    expect(landAfterRestore(document, ["brand.new.area"])).toBeNull();
    expect(document.activeElement).toBe(document.body);
    document.body.innerHTML = "";
    expect(landAfterRestore(document, ["channels.read"])).toBeNull();
  });
});
