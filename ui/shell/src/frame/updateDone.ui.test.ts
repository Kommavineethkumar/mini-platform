// @vitest-environment happy-dom
// The update icon after an update, and where its tip is drawn. The icon goes the moment the update is in, in the side bar, the
// launcher and the Library at once: it must not wait for the next read of the updates list or the catalogue, which ask every
// connected portal and can take seconds, or fail with no connection.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { Launcher } from "./Launcher";
import { UpdateButton, tipPlace } from "./UpdateButton";
import { LibraryPage } from "../pages/library";
import { recentUpdates, refreshUpdates, startUpdate, updateFailures, updateOffers, updateReview, updatingApps } from "../state/updates";
import type { UpdateOffer } from "../state/updatesModel";
import { launcher } from "../state/launcher";
import { apps, layout, toasts } from "../state/store";
import { setTyping } from "../state/unsaved";
import { must } from "../testSupport";

let root: HTMLElement;
const app = (id: string, version: string) => ({ id, version, enabled: true, source: "portal:p", scope: { kind: "user" }, manifest: { id, name: id.toUpperCase(), version, entry: { ui: "ui/index.html" }, publisher: { id: "x", name: "X" }, views: [{ id: "main", title: id, slots: ["pane"] }], capabilities: [] } }) as never;
const offer = (appId: string, o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId, name: appId.toUpperCase(), from: "1.0.0", to: "1.1.0", added: [], policy: "click", locked: false, ...o });
const entry = (id: string) => ({ packageId: id, name: id.toUpperCase(), version: "1.1.0", source: "portal:p", scopeKind: "user", availability: "available", installed: true, installedVersion: "1.0.0", updateAvailable: true, permissionsAdded: [], updatePolicy: { value: "click", source: "default", locked: false }, summary: "", manifest: { id, name: id, capabilities: [] } });
const never = new Promise<never>(() => {});
// Reads of the updates list that are still under way. A later read joins one that is, so each test ends its own.
let reads: (() => void)[] = [];
const unanswered = () => new Promise<never>((_, no) => { reads.push(() => no(new Error("offline"))); });
/** Ends the reads under way, and the one that waited for them (state/updates.ts). */
const endReads = async () => { do { for (const end of reads.splice(0)) end(); await flush(); } while (reads.length); };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const icon = (id: string, at: ParentNode = document) => at.querySelector<HTMLButtonElement>(`.upd-btn[data-app="${id}"]`);
const tip = () => document.querySelector<HTMLElement>(".upd-tip");

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
  updateFailures.value = {}; updateReview.value = null; updatingApps.value = new Set(); recentUpdates.value = {}; toasts.value = [];
  apps.value = [app("a", "1.0.0"), app("b", "1.0.0")];
  updateOffers.value = { a: offer("a"), b: offer("b") };
  vi.spyOn(api, "apps").mockResolvedValue([]);
});
afterEach(async () => {
  await endReads();
  act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; updateOffers.value = {}; recentUpdates.value = {}; toasts.value = [];
});

describe("the update icon after an update", () => {
  it("says the version it is now, unless a pane waits for someone's typing and says that itself", async () => {
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockImplementation(unanswered);
    act(() => { layout.value = { ...layout.value, items: [{ id: "pane-a", appId: "a", viewId: "main" } as never] }; setTyping("pane-a", true); });
    await act(async () => { await startUpdate("a", offer("a")); await startUpdate("b", offer("b")); });
    expect(toasts.value.map((t) => t.text)).toEqual(["B is now 1.1.0"]);
    act(() => { setTyping("pane-a", false); });
    await act(async () => { await startUpdate("a", offer("a", { to: "1.2.0" })); });
    expect(toasts.value.map((t) => t.text)).toContain("A is now 1.2.0");
    act(() => { layout.value = { ...layout.value, items: [] }; });
  });

  it("goes in every place at once, while the updates list is still being read", async () => {
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockImplementation(unanswered);
    act(() => { render(h("div", {}, h("aside", {}, h(UpdateButton, { appId: "a" }), h(UpdateButton, { appId: "b" })), h(Launcher, {})), root); });
    expect(root.querySelectorAll('.upd-btn[data-app="a"]').length).toBeGreaterThan(1);
    act(() => { must(icon("a", must(root.querySelector(".lc-panel")))).click(); });
    await flush();
    expect(icon("a")).toBeNull();
    expect(icon("b")).not.toBeNull();
  });

  it("goes when the updates list cannot be read (no connection)", async () => {
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockRejectedValue(new Error("offline"));
    act(() => { render(h(UpdateButton, { appId: "a" }), root); });
    act(() => { must(icon("a")).click(); });
    await flush();
    expect(icon("a")).toBeNull();
  });

  it("goes in the Library: the card's button, the count, the line of updates and the Updates row", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce({ entries: [entry("a"), entry("b")], uncheckedUpdates: [] } as never).mockReturnValue(never);
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockImplementation(unanswered);
    await act(async () => { render(h(LibraryPage, { params: { tab: "updates" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root); });
    await flush();
    expect(root.querySelectorAll("[data-update-row]").length).toBe(2);
    act(() => { must(root.querySelector<HTMLElement>('[data-update-row="a"] button[aria-label="Update A"]')).click(); });
    await flush();
    expect(root.querySelector('[data-update-row="a"]')).toBeNull();
    expect(root.querySelector('[data-update-row="b"]')).not.toBeNull();
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toContain("Updates · 1");
    act(() => { must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Apps")).click(); });
    await flush();
    expect(root.querySelector('button[aria-label="Update A"]')).toBeNull();
    expect(root.querySelector('button[aria-label="Update B"]')).not.toBeNull();
  });

  it("goes in a second window as soon as its app list has the new version", async () => {
    act(() => { render(h(UpdateButton, { appId: "a" }), root); });
    expect(icon("a")).not.toBeNull();
    act(() => { apps.value = [app("a", "1.1.0"), app("b", "1.0.0")]; });
    expect(icon("a")).toBeNull();
  });

  it("stays after a try that failed, and says so", async () => {
    vi.spyOn(api, "updateApp").mockRejectedValue(new Error("It could not start."));
    vi.spyOn(api, "updates").mockImplementation(unanswered);
    act(() => { render(h(UpdateButton, { appId: "a" }), root); });
    act(() => { must(icon("a")).click(); });
    await flush();
    expect(must(icon("a")).dataset.state).toBe("error");
  });

  it("pressed from the keyboard, hands the focus to the app beside it, or takes it back after a failed try", async () => {
    vi.spyOn(api, "updates").mockImplementation(unanswered);
    const send = vi.spyOn(api, "updateApp").mockRejectedValueOnce(new Error("It could not start.")).mockResolvedValue({ status: "updated", app: {} as never });
    act(() => { render(h(Launcher, {}), root); });
    const press = async () => {
      act(() => { must(icon("a")).focus(); });
      act(() => { must(icon("a")).click(); must(icon("a")).blur(); });
      await flush();
    };
    await press();
    expect(document.activeElement).toBe(icon("a"));
    await press();
    expect(send).toHaveBeenCalledTimes(2);
    expect(icon("a")).toBeNull();
    expect((document.activeElement as HTMLElement).className).toBe("lc-open");
  });

  it("closes the launcher when the update asks for more, so its review is not under the panel", async () => {
    vi.spyOn(api, "updates").mockImplementation(unanswered);
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "review", review: { reviewId: "r1", app: { id: "a", name: "A", version: "1.1.0" }, capabilities: [] } } as never);
    launcher.show();
    act(() => { render(h(Launcher, {}), root); });
    act(() => { must(icon("a")).click(); });
    await flush();
    expect(updateReview.value?.review.reviewId).toBe("r1");
    expect(launcher.open.value).toBe(false);
  });

  it("comes back for the same version after the app went back to the one before, and for a newer version", async () => {
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} as never });
    const read = vi.spyOn(api, "updates").mockImplementation(unanswered);
    act(() => { render(h(UpdateButton, { appId: "a" }), root); });
    act(() => { must(icon("a")).click(); });
    await flush();
    act(() => { apps.value = [app("a", "1.1.0")]; });
    expect(icon("a")).toBeNull();
    act(() => { apps.value = [app("a", "1.0.0")]; }); // rolled back
    expect(icon("a")).not.toBeNull();
    act(() => { apps.value = [app("a", "1.1.0")]; });
    await endReads();
    read.mockResolvedValue({ updates: [{ appId: "a", name: "A", installedVersion: "1.1.0", version: "1.2.0", permissionsAdded: [], policy: { value: "click", source: "default", locked: false } }] } as never);
    await act(async () => { await refreshUpdates(); });
    expect(icon("a")).not.toBeNull();
  });
});

describe("the update icon's tip", () => {
  it("sits under the icon, moves in from the sides, and goes above it at the window's foot", () => {
    const win = { w: 1000, h: 700 };
    expect(tipPlace({ left: 492, top: 300, width: 16, height: 16 }, { w: 200, h: 24 }, win)).toEqual({ x: 500, y: 322 });
    expect(tipPlace({ left: 4, top: 300, width: 16, height: 16 }, { w: 200, h: 24 }, win)).toEqual({ x: 108, y: 322 });
    expect(tipPlace({ left: 980, top: 300, width: 16, height: 16 }, { w: 200, h: 24 }, win)).toEqual({ x: 892, y: 322 });
    expect(tipPlace({ left: 492, top: 680, width: 16, height: 16 }, { w: 200, h: 24 }, win)).toEqual({ x: 500, y: 650 });
  });

  it("is drawn over the window, not inside the launcher's panel, whose own transform would move it", () => {
    act(() => { render(h(Launcher, {}), root); });
    act(() => { must(icon("a", must(root.querySelector(".lc-panel")))).dispatchEvent(new MouseEvent("mouseenter")); });
    expect(must(tip()).textContent).toBe("Update available - click to update");
    expect(must(tip()).closest(".lc-panel")).toBeNull();
    expect(must(tip()).closest("#mini-overlay-root")).not.toBeNull();
  });

  it("goes when the list under it scrolls, when the window changes size, and with its icon", async () => {
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockImplementation(unanswered);
    act(() => { render(h("div", { class: "list" }, h(UpdateButton, { appId: "a" })), root); });
    const over = () => act(() => { must(icon("a")).dispatchEvent(new MouseEvent("mouseenter")); });
    over();
    act(() => { must(root.querySelector(".list")).dispatchEvent(new Event("scroll")); });
    expect(tip()).toBeNull();
    over();
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(tip()).toBeNull();
    over();
    expect(tip()).not.toBeNull();
    act(() => { must(icon("a")).click(); });
    await flush();
    expect(tip()).toBeNull();
  });
});
