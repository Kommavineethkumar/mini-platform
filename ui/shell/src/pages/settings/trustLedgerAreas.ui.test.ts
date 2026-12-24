// @vitest-environment happy-dom
// Round one hundred and seventy-two: the Library's line about an area the map does not draw opens the Trust ledger at that
// app's area. The ledger shows the lines for it (a grant the person gave on a request, `grant:<id>`, action `cap:<area>`) under
// Yeses, scrolls to the first and lights them for a moment, and never takes the keyboard. With no line for it, one calm line says
// so and the ledger opens as before. Nothing is struck, restored or stored by opening it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { AREA_LIT_MS, TrustLedger } from "./TrustLedger";
import { areaLines, ledgerAreasFrom, ledgerAreasKey, noAreaLine, restorableAreaLine } from "./trustLogic";

const DAY = 86_400_000;
const APP = "dev.mini.chatwatch";
let root: HTMLElement;
let lines: HostTrustLine[] = [];

const rule = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const grant = (id: string, cap: string, o: Partial<HostTrustLine> = {}): HostTrustLine => rule({
  id: `grant:${id}`, ref: { store: "grant", id }, source: "app", who: { kind: "app", name: "Chat Watch", id: APP }, kind: "other", action: `cap:${cap}`, ...o,
});

beforeEach(() => {
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mountAt = async (focusAreas?: { app: string; areas: string[]; at?: number }) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), focusAreas }), root); });
  await flush(); await flush(); await flush();
};
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const row = (id: string) => root.querySelector<HTMLElement>(`#tl-line-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`);
const litRows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row.lit")].map((r) => r.id);
const pressed = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === label)?.getAttribute("aria-selected");

describe("the lines for an app's areas", () => {
  it("reads the param back only with an app and at least one area", () => {
    expect(ledgerAreasFrom({ app: APP, areas: ["channels.read", "channels.read", 3, ""] })).toEqual({ app: APP, areas: ["channels.read"] });
    expect(ledgerAreasFrom({ app: APP, areas: [] })).toBeUndefined();
    expect(ledgerAreasFrom({ app: "", areas: ["channels.read"] })).toBeUndefined();
    expect(ledgerAreasFrom("channels.read")).toBeUndefined();
    expect(ledgerAreasFrom(undefined)).toBeUndefined();
  });

  it("keeps the press's time only as a number, and tells one press from the next (round one hundred and eighty-one)", () => {
    expect(ledgerAreasFrom({ app: APP, areas: ["channels.read"], at: 5 })).toEqual({ app: APP, areas: ["channels.read"], at: 5 });
    expect(ledgerAreasFrom({ app: APP, areas: ["channels.read"], at: "5" })).toStrictEqual({ app: APP, areas: ["channels.read"] });
    expect(ledgerAreasFrom({ app: APP, areas: ["channels.read"], at: Number.NaN })).toStrictEqual({ app: APP, areas: ["channels.read"] });
    const one = ledgerAreasKey({ app: APP, areas: ["channels.read"], at: 1 });
    expect(ledgerAreasKey({ app: APP, areas: ["channels.read"], at: 1 })).toBe(one);
    expect(ledgerAreasKey({ app: APP, areas: ["channels.read"], at: 2 })).not.toBe(one);
    expect(ledgerAreasKey({ app: APP, areas: ["channels.send"], at: 1 })).not.toBe(one);
    expect(ledgerAreasKey({ app: APP, areas: ["channels.read"] })).not.toBe(one);
    expect(ledgerAreasKey(undefined)).toBe("");
  });

  it("matches only that app's request grants for those areas, and restores only a struck line that did not end while struck", () => {
    const now = Date.now();
    const all = [
      grant("g1", "channels.read", { status: "revoked", revokedAt: now - DAY }),
      grant("g2", "channels.read", { who: { kind: "app", name: "Other", id: "dev.other" } }),
      grant("g3", "channels.send"),
      grant("g4", "channels.read", { decision: "deny" }),
      rule({ action: "cap:channels.read" }),
    ];
    expect(areaLines(all, { app: APP, areas: ["channels.read"] }).map((l) => l.id)).toEqual(["grant:g1"]);
    expect(areaLines(all, { app: APP, areas: ["channels.read", "channels.send"] }).map((l) => l.id)).toEqual(["grant:g1", "grant:g3"]);
    expect(restorableAreaLine(all[0], now)).toBe(true);
    expect(restorableAreaLine(grant("g5", "channels.read", { status: "revoked", expiresAt: now - 1 }), now)).toBe(false);
    expect(restorableAreaLine(all[2], now)).toBe(false);
    expect(noAreaLine(1)).toBe("Nothing you allowed matches that area.");
    expect(noAreaLine(2)).toBe("Nothing you allowed matches those areas.");
  });
});

describe("the Trust ledger opened at an app's area from the Library", () => {
  it("shows the struck line under Allowed, scrolls to it and lights it for a moment, without taking the keyboard", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    lines = [rule(), grant("g9", "host.metrics"), grant("g1", "channels.read", { status: "revoked", revokedAt: Date.now() - DAY })];
    const revoke = vi.spyOn(api, "revokeTrust");
    const restore = vi.spyOn(api, "restoreTrust");
    const seen: string[] = [];
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { seen.push(this.id); });
    const before = document.activeElement;
    await mountAt({ app: APP, areas: ["channels.read"] });
    expect(pressed("Allowed")).toBe("true");
    expect(litRows()).toEqual(["tl-line-grant_g1"]);
    expect(row("grant:g1")?.querySelector(".tl-restore")).not.toBeNull();
    expect(seen).toEqual(["tl-line-grant_g1"]);
    expect(said()).toBe("This is the permission for that area. Restore puts that access back.");
    expect(document.activeElement).toBe(before);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(AREA_LIT_MS); });
    await flush();
    expect(litRows()).toEqual([]);
    expect(row("grant:g1")).not.toBeNull();
    scroll.mockRestore();
  });

  it("lights every line for the areas named, and says Restore only where it can put one back", async () => {
    lines = [grant("g1", "channels.read"), grant("g2", "channels.send"), grant("g3", "host.metrics")];
    await mountAt({ app: APP, areas: ["channels.read", "channels.send"] });
    expect(litRows().sort()).toEqual(["tl-line-grant_g1", "tl-line-grant_g2"]);
    expect(said()).toBe("These are the permissions for those areas.");
  });

  it("says nothing there matches when no line is for that area, and opens as before", async () => {
    lines = [rule(), grant("g2", "channels.read", { who: { kind: "app", name: "Other", id: "dev.other" } })];
    await mountAt({ app: APP, areas: ["channels.read"] });
    expect(said()).toBe("Nothing you allowed matches that area.");
    expect(litRows()).toEqual([]);
    expect(pressed("Allowed")).toBe("true");
    expect(row("rule:r1")).not.toBeNull();
    expect(row("grant:g2")).not.toBeNull();
  });

  it("a second press for the same area while Settings stays open shows Yeses again and lights the line again (round one hundred and eighty-one)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    lines = [rule(), grant("g9", "host.metrics"), grant("g1", "channels.read", { status: "revoked", revokedAt: Date.now() - DAY })];
    const revoke = vi.spyOn(api, "revokeTrust");
    const restore = vi.spyOn(api, "restoreTrust");
    const seen: string[] = [];
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { seen.push(this.id); });
    const props = (focusAreas: { app: string; areas: string[]; at?: number }) => ({ rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), focusAreas });
    await mountAt({ app: APP, areas: ["channels.read"], at: 1 });
    expect(litRows()).toEqual(["tl-line-grant_g1"]);
    act(() => { vi.advanceTimersByTime(AREA_LIT_MS); });
    await flush();
    expect(litRows()).toEqual([]);
    // The person moves away within the ledger: to Blocks.
    const blocks = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === "Blocked");
    act(() => { blocks?.click(); });
    await flush();
    expect(pressed("Allowed")).toBe("false");
    // The same params again (Settings drawn again, the lines read again) is the same press: nothing is lit again.
    act(() => { render(h(TrustLedger, props({ app: APP, areas: ["channels.read"], at: 1 })), root); });
    await flush(); await flush();
    expect(litRows()).toEqual([]);
    expect(pressed("Allowed")).toBe("false");
    // A second press on the Library's button carries a new time: Yeses again, scrolled back to the line and lit for a moment.
    const before = document.activeElement;
    seen.length = 0;
    act(() => { render(h(TrustLedger, props({ app: APP, areas: ["channels.read"], at: 2 })), root); });
    await flush(); await flush();
    expect(pressed("Allowed")).toBe("true");
    expect(litRows()).toEqual(["tl-line-grant_g1"]);
    expect(seen).toEqual(["tl-line-grant_g1"]);
    expect(said()).toBe("This is the permission for that area. Restore puts that access back.");
    expect(document.activeElement).toBe(before);
    act(() => { vi.advanceTimersByTime(AREA_LIT_MS); });
    await flush();
    expect(litRows()).toEqual([]);
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
    scroll.mockRestore();
  });

  it("a second press while the line is still lit keeps it lit for a full moment from that press", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    lines = [grant("g1", "channels.read", { status: "revoked", revokedAt: Date.now() - DAY })];
    await mountAt({ app: APP, areas: ["channels.read"], at: 1 });
    act(() => { vi.advanceTimersByTime(AREA_LIT_MS - 500); });
    act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), focusAreas: { app: APP, areas: ["channels.read"], at: 2 } }), root); });
    await flush(); await flush();
    act(() => { vi.advanceTimersByTime(1000); });
    await flush();
    expect(litRows()).toEqual(["tl-line-grant_g1"]);
    act(() => { vi.advanceTimersByTime(AREA_LIT_MS); });
    await flush();
    expect(litRows()).toEqual([]);
  });

  it("opened without areas says nothing new", async () => {
    lines = [grant("g1", "channels.read", { status: "revoked", revokedAt: Date.now() - DAY })];
    await mountAt();
    expect(said()).toBe("");
    expect(litRows()).toEqual([]);
  });
});
