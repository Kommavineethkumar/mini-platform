// @vitest-environment happy-dom
// What it can touch, round one hundred and sixty-nine: Open in Library on a widget that stopped, for an area the map does not draw.
// Round one hundred and forty-five lit the areas a stopped widget names on the app's map, but an area with no fixed tile is drawn
// only while the app holds it, so once taken back nothing was lit and the page opened at Granted with no word. Now one plain line
// in Granted names it, is lit and brought into view, and offers Open the Trust ledger. It only says: nothing is asked or changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings } from "./AppSettings";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { UNDRAWN_LEDGER_TEXT, UNDRAWN_RESTORE_SOME_TEXT, UNDRAWN_RESTORE_TEXT, UNNAMED_AREA, undrawnAreas, undrawnLedgerText, undrawnNames, undrawnText } from "./areasNote";
import { api } from "../../api/client";
import { layout } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { resetPutBacksForTest } from "../common/touchPutBack";

const APP = "dev.mini.chatwatch";
const fixture = (grants: unknown[] = []) => ({
  id: APP, version: "1.0.0", scope: { kind: "user" }, source: "local", sha256: "1", installedAt: 1, enabled: true, required: false,
  settings: {}, grants, uninstallReview: { keep: "k", purge: "p" },
  manifest: {
    id: APP, name: "Chat Watch", version: "1.0.0", publisher: { name: "Mini" }, actions: [], views: [], settings: [],
    capabilities: [{ id: "host.metrics", reason: "Shows how busy Mini is" }, { id: "channels.read", reason: "Counts connected chats" }, { id: "brand.new.area" }],
  },
}) as unknown as Awaited<ReturnType<typeof api.app>>;

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  resetLabsForTest();
  resetPutBacksForTest();
  layout.value = emptyLayout();
  root = document.createElement("div");
  document.body.append(root);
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
const mount = (focus: { section: string; at?: unknown; areas?: readonly string[] } | undefined, openLedger?: (at: { app: string; areas: string[] }) => void) => act(async () => {
  render(h(AppSettings, { appId: APP, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {}, focus, openLedger }), root);
});
const lit = () => [...root.querySelectorAll<HTMLElement>(".app-set-flash")].map((e) => e.getAttribute("data-cap") ?? (e.hasAttribute("data-areas-note") ? "note" : e.getAttribute("data-app-section")));
const note = () => root.querySelector<HTMLElement>('[data-app-section="granted"] [data-testid="areas-note"]');
const tile = (cap: string) => root.querySelector<HTMLElement>(`[data-app-section="granted"] [data-cap="${cap}"]`);
const ready = () => vi.waitFor(() => expect(tile("host.metrics")).not.toBeNull());

describe("the areas the map does not draw", () => {
  const declared = [{ id: "host.metrics" }, { id: "channels.read" }, { id: "channels.send" }];
  it("keeps only areas the app declares and the map does not draw, in the order named, each once", () => {
    expect(undrawnAreas(["channels.send", "host.metrics", "channels.read", "channels.send", "not.declared"], declared, new Set(["host.metrics"])))
      .toEqual(["channels.send", "channels.read"]);
    expect(undrawnAreas(["channels.read"], declared, new Set(["channels.read"]))).toEqual([]);
    expect(undrawnAreas(undefined, declared, new Set())).toEqual([]);
    expect(undrawnAreas([], declared, new Set())).toEqual([]);
  });

  it("names them in plain words, an unknown area never by its id", () => {
    expect(undrawnNames(["channels.read", "storage.person"])).toEqual(["Connected chats", "Your own data, across workspaces"]);
    expect(undrawnNames(["brand.new.area", "another.new.one"])).toEqual([UNNAMED_AREA]);
    expect(undrawnText(["channels.read"], "Chat Watch")).toBe("The widget stopped for Connected chats, which has no tile on this map now that Chat Watch no longer has it.");
    expect(undrawnText(["channels.read", "channels.send"], "Chat Watch"))
      .toBe("The widget stopped for Connected chats and Messages to your chats, which have no tile on this map now that Chat Watch no longer has them.");
    expect(undrawnText(["channels.read", "channels.send", "host.service", "storage.person"], "Chat Watch"))
      .toBe("The widget stopped for Connected chats, Messages to your chats and 2 more, which have no tile on this map now that Chat Watch no longer has them.");
    const unknown = undrawnText(["brand.new.area"], "Chat Watch");
    expect(unknown).toBe("The widget stopped for an area this version of Mini can't name, which has no tile on this map now that Chat Watch no longer has it.");
    expect(unknown).not.toContain("brand.new.area");
    expect(undrawnText([], "Chat Watch")).toBe("");
  });
});

describe("the app's Library page opened at an area the map does not draw", () => {
  it("says so in Granted, lights the line and brings it into view in place of the whole section", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    const revoke = vi.spyOn(api, "revokeGrant");
    const seen: string[] = [];
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { seen.push(this.hasAttribute("data-areas-note") ? "note" : this.getAttribute("data-cap") ?? "section"); });
    const openLedger = vi.fn();
    await mount({ section: "granted", at: 1, areas: ["channels.read"] }, openLedger);
    await ready();
    await settle();
    expect(tile("channels.read")).toBeNull();
    expect(note()?.textContent).toContain("The widget stopped for Connected chats, which has no tile on this map now that Chat Watch no longer has it.");
    expect(note()?.textContent).toContain(UNDRAWN_LEDGER_TEXT);
    expect(note()?.textContent).not.toContain("channels.read");
    expect(lit()).toEqual(["note"]);
    expect(seen).toEqual(["note"]);
    // It never takes the keyboard, and nothing was revoked or put back by opening the page.
    expect(document.activeElement?.closest("[data-areas-note]") ?? null).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    expect(openLedger).not.toHaveBeenCalled();
    const btn = [...(note()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Open the Trust ledger");
    expect(btn).toBeTruthy();
    act(() => { btn?.click(); });
    expect(openLedger).toHaveBeenCalledTimes(1);
    // Round one hundred and seventy-two: the button carries the app and the area to the ledger (ids, in memory, never shown).
    expect(openLedger).toHaveBeenCalledWith({ app: APP, areas: ["channels.read"] });
    scroll.mockRestore();
  });

  it("lights a drawn area's tile first and the line beside it when the open names both", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    const seen: string[] = [];
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { seen.push(this.hasAttribute("data-areas-note") ? "note" : this.getAttribute("data-cap") ?? "section"); });
    await mount({ section: "granted", at: 2, areas: ["host.metrics", "channels.read", "brand.new.area"] });
    await ready();
    await settle();
    expect(lit()).toEqual(["note", "host.metrics"]);
    expect(seen).toEqual(["host.metrics"]);
    expect(note()?.textContent).toContain("The widget stopped for Connected chats and an area this version of Mini can't name, which have no tile");
    expect(note()?.textContent).not.toContain("brand.new.area");
    // With no way to open the ledger, the page does not point at it.
    expect(note()?.textContent).not.toContain(UNDRAWN_LEDGER_TEXT);
    expect(note()?.querySelector("button")).toBeNull();
    scroll.mockRestore();
  });

  it("says nothing while the app still holds the area: its tile under Other is lit as before", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture([{ id: "g1", capability: "channels.read", decision: "allow", grantedBy: "request" }]));
    await mount({ section: "granted", at: 3, areas: ["channels.read"] }, () => {});
    await vi.waitFor(() => expect(tile("channels.read")).not.toBeNull());
    await settle();
    expect(note()).toBeNull();
    expect(lit()).toEqual(["channels.read"]);
  });

  it("says nothing for an area the app does not declare, with no areas named, or with the map off", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ section: "granted", at: 4, areas: ["channels.send"] }, () => {});
    await ready();
    await settle();
    expect(note()).toBeNull();
    expect(lit()).toEqual(["granted"]);
    act(() => { render(null, root); });
    await mount({ section: "granted", at: 5 }, () => {});
    await ready();
    await settle();
    expect(note()).toBeNull();
    expect(lit()).toEqual(["granted"]);
    act(() => { render(null, root); });
    labTouch.value = false;
    await mount({ section: "granted", at: 6, areas: ["channels.read"] }, () => {});
    await vi.waitFor(() => expect(root.querySelector('[data-app-section="granted"]')).not.toBeNull());
    await settle();
    expect(root.querySelector('[data-testid="areas-note"]')).toBeNull();
    expect(lit()).toEqual(["granted"]);
  });
});

// Round one hundred and seventy-two: the words beside Open the Trust ledger drop "may" only when the ledger's own lines answer it.
const DAY = 86_400_000;
const grantLine = (id: string, cap: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: `grant:${id}`, ref: { store: "grant", id }, source: "app", decision: "allow", who: { kind: "app", name: "Chat Watch", id: APP }, kind: "other",
  action: `cap:${cap}`, where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" }, risk: "low",
  givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "revoked", revokedAt: Date.now() - DAY, ...o,
});

describe("what the line says about the Trust ledger", () => {
  it("says it can be restored only where a struck line for that app and area can be put back, else may", () => {
    const now = Date.now();
    const struck = grantLine("g1", "channels.read");
    expect(undrawnLedgerText([struck], APP, ["channels.read"], now)).toBe(UNDRAWN_RESTORE_TEXT);
    expect(undrawnLedgerText([struck], APP, ["channels.read", "channels.send"], now)).toBe(UNDRAWN_RESTORE_SOME_TEXT);
    expect(undrawnLedgerText([struck, grantLine("g2", "channels.send")], APP, ["channels.read", "channels.send"], now)).toBe(UNDRAWN_RESTORE_TEXT);
    // Ended while struck, not struck at all, another app's, or the ledger unread: "may", as before.
    expect(undrawnLedgerText([grantLine("g1", "channels.read", { expiresAt: now - 1 })], APP, ["channels.read"], now)).toBe(UNDRAWN_LEDGER_TEXT);
    expect(undrawnLedgerText([grantLine("g1", "channels.read", { status: "active", revokedAt: undefined })], APP, ["channels.read"], now)).toBe(UNDRAWN_LEDGER_TEXT);
    expect(undrawnLedgerText([grantLine("g1", "channels.read", { who: { kind: "app", name: "Other", id: "dev.other" } })], APP, ["channels.read"], now)).toBe(UNDRAWN_LEDGER_TEXT);
    expect(undrawnLedgerText(null, APP, ["channels.read"], now)).toBe(UNDRAWN_LEDGER_TEXT);
    expect(undrawnLedgerText([], APP, ["channels.read"], now)).toBe(UNDRAWN_LEDGER_TEXT);
    expect(UNDRAWN_RESTORE_TEXT).not.toMatch(/\bmay\b/);
  });

  it("on the real page, reads the ledger and says plainly that it can be restored there", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    const trust = vi.spyOn(api, "trust").mockResolvedValue({ lines: [grantLine("g1", "channels.read")] });
    const restore = vi.spyOn(api, "restoreTrust");
    const openLedger = vi.fn();
    await mount({ section: "granted", at: 7, areas: ["channels.read"] }, openLedger);
    await ready();
    await settle();
    expect(note()?.textContent).toContain(UNDRAWN_RESTORE_TEXT);
    expect(note()?.textContent).not.toContain(UNDRAWN_LEDGER_TEXT);
    expect(trust).toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
    expect(openLedger).not.toHaveBeenCalled();
  });

  it("keeps may when the ledger has no such line or can't be read", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    vi.spyOn(api, "trust").mockRejectedValue(new Error("offline"));
    await mount({ section: "granted", at: 8, areas: ["channels.read"] }, () => {});
    await ready();
    await settle();
    expect(note()?.textContent).toContain(UNDRAWN_LEDGER_TEXT);
  });
});
