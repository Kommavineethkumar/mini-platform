// @vitest-environment happy-dom
// The quiet Update all in the launcher and on the Library's line of updates: there only while something can update without a
// review, one app after the other, each icon gone as its own update is in, a failed one left as it was, and access never waved through.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { Launcher } from "../../frame/Launcher";
import { LibraryPage } from "../library";
import { updateAll } from "../library/updateAll";
import { recentUpdates, updateFailures, updateOffers, updateReview, updatingApps } from "../../state/updates";
import type { UpdateOffer } from "../../state/updatesModel";
import { apps, toasts } from "../../state/store";
import { must } from "../../testSupport";

let root: HTMLElement;
const app = (id: string) => ({ id, version: "1.0.0", enabled: true, scope: { kind: "user" }, manifest: { id, name: id.toUpperCase(), version: "1.0.0", entry: { ui: "ui/index.html" }, publisher: { id: "x", name: "X" }, views: [{ id: "main", title: id, slots: ["pane"] }], capabilities: [] } }) as never;
const more = [{ id: "net.fetch", change: "new" as const }];
const offer = (appId: string, o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId, name: appId.toUpperCase(), from: "1.0.0", to: "1.1.0", added: [], policy: "click", locked: false, ...o });
const entry = (id: string, added: unknown[] = []) => ({ packageId: id, name: id.toUpperCase(), version: "1.1.0", source: "portal:p", scopeKind: "user", availability: "available", installed: true, installedVersion: "1.0.0", updateAvailable: true, permissionsAdded: added, updatePolicy: { value: "click", source: "default", locked: false }, summary: "", manifest: { id, name: id, capabilities: [] } });
const done = { status: "updated" as const, app: {} as never };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const icon = (id: string) => document.querySelector(`.upd-btn[data-app="${id}"]`);
const all = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^(Update all \d|Update [A-Z]$|Updating \d)/.test(b.textContent ?? ""));
const offers = (...xs: UpdateOffer[]) => { apps.value = xs.map((x) => app(x.appId)); updateOffers.value = Object.fromEntries(xs.map((x) => [x.appId, x])); };
/** `updateApp`, each call answered by hand. */
const held = () => {
  const calls: { id: string; ok: () => Promise<void>; no: () => Promise<void> }[] = [];
  vi.spyOn(api, "updateApp").mockImplementation((id) => new Promise((ok, no) => { calls.push({ id, ok: () => act(async () => { ok(done); await new Promise((r) => setTimeout(r, 0)); }), no: () => act(async () => { no(new Error("The server is busy.")); await new Promise((r) => setTimeout(r, 0)); }) }); }));
  return calls;
};

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
  updateFailures.value = {}; updateReview.value = null; updatingApps.value = new Set(); recentUpdates.value = {}; toasts.value = [];
  vi.spyOn(api, "updates").mockReturnValue(new Promise(() => {}));
  vi.spyOn(api, "apps").mockResolvedValue([]);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; updateOffers.value = {}; recentUpdates.value = {}; toasts.value = [];
});

describe("in the launcher", () => {
  it("is there only when an update can go in without a review", () => {
    offers();
    act(() => { render(h(Launcher, {}), root); });
    expect(all()).toBeUndefined();
    act(() => { offers(offer("a", { added: more }), offer("b", { policy: "off" })); });
    expect(all()).toBeUndefined();
    act(() => { offers(offer("a", { added: more }), offer("b")); });
    expect(all()?.textContent).toBe("Update B");
    act(() => { offers(offer("a", { added: more }), offer("b"), offer("c")); });
    expect(all()?.textContent).toBe("Update all 2");
    expect(all()?.title).toBe("Updates one app after the other. A asks for more access, so it waits for your review.");
  });

  it("clears each icon as its own update is in, goes on after a failed one, and leaves the review for the person", async () => {
    offers(offer("a"), offer("b"), offer("c"), offer("d", { added: more }));
    const calls = held();
    act(() => { render(h(Launcher, {}), root); });
    const button = must(all());
    act(() => { button.focus(); button.click(); button.click(); });
    expect(calls.map((c) => c.id)).toEqual(["a"]);
    expect(all()?.textContent).toBe("Updating 1 of 3…");
    expect(document.activeElement).toBe(button);
    await must(calls[0]).ok();
    expect(icon("a")).toBeNull();
    expect(icon("b")).not.toBeNull();
    await must(calls[1]).no();
    expect(icon("b")?.getAttribute("data-state")).toBe("error");
    await must(calls[2]).ok();
    expect(calls.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(icon("c")).toBeNull();
    expect(icon("d")?.getAttribute("data-needs")).toBe("review");
    expect(updateReview.value).toBeNull();
    expect(toasts.value.map((t) => t.text)).toEqual(["Couldn’t update B. Updated A and C. D needs your review."]);
    expect(all()?.textContent).toBe("Update B"); // to try again
  });

  it("gives the search field the keyboard when the last update takes the button away", async () => {
    offers(offer("a"));
    vi.spyOn(api, "updateApp").mockResolvedValue(done);
    act(() => { render(h(Launcher, {}), root); });
    act(() => { must(all()).focus(); must(all()).click(); });
    await flush();
    expect(all()).toBeUndefined();
    expect(document.activeElement).toBe(root.querySelector('input[role="combobox"]'));
  });
});

describe("in the Library", () => {
  it("has one button on the line of updates, and the line, the cards and the count follow each update", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce({ entries: [entry("a"), entry("b"), entry("d", more)], uncheckedUpdates: [] } as never).mockReturnValue(new Promise(() => {}));
    apps.value = [app("a"), app("b"), app("d")];
    const calls = held();
    await act(async () => { render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), root); });
    await flush();
    // The line leads to the Updates tab, which has Update all; it has no second button for the same thing.
    expect(all()).toBeUndefined();
    expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "Review updates")).toHaveLength(1);
    act(() => { void updateAll([offer("a"), offer("b")]); });
    await must(calls[0]).ok();
    expect(root.textContent).toContain("2 updates ready:");
    expect(document.querySelector('button[aria-label="Update A"]')).toBeNull();
    await must(calls[1]).ok();
    expect(calls.map((c) => c.id)).toEqual(["a", "b"]);
    expect(root.textContent).toContain("1 update ready:");
    expect(document.querySelector('button[aria-label="Update D"]')).not.toBeNull();
  });
});
