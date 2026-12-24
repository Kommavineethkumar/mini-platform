// @vitest-environment happy-dom
// Flows LIB-05 and LIB-08 in the Library (portal.html). LIB-05: the ⋯ menu next to Search holds Install from file…, Publish…
// and Catalogue sources (then My listings and Developer settings), and Catalogue sources lists every source. LIB-08: a card or
// Updates row says it is updating, "Update failed · Retry" with "You are still on …" after a failed
// try (Retry is the same one-click update), and "Updated" for a while after it worked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeAllPopups } from "@mini/kit";
import { api } from "../../api/client";
import { LibraryMenu, LIBRARY_MENU } from "../library/LibraryMenu";
import { UpdateButton } from "../../frame/UpdateButton";
import { CatalogSources, CatalogSourcesDialog } from "../library/CatalogSources";
import { UpdateStatus } from "../library/UpdateStatus";
import { LibraryPage } from "../library";
import type { SourceRow } from "../library/savedCatalog";
import { noteUpdated, recentUpdates, updateFailures, updateOffers, updatingApps } from "../../state/updates";
import { UPDATED_FOR_MS, updateStatus, type UpdateOffer } from "../../state/updatesModel";
import { contexts, toasts } from "../../state/store";

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  root = document.createElement("div"); root.id = "app"; document.body.appendChild(root);
  updateFailures.value = {}; updatingApps.value = new Set(); updateOffers.value = {}; recentUpdates.value = {}; toasts.value = [];
});
afterEach(() => {
  act(() => { closeAllPopups(); render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); updateFailures.value = {}; updatingApps.value = new Set(); recentUpdates.value = {}; toasts.value = [];
});
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const press = (label: string) => act(() => { must(button(label), label).click(); });
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim());

describe("the Library's ⋯ menu (LIB-05)", () => {
  it("lists Install from file…, Publish… and Catalogue sources first, and each row opens its own thing", () => {
    const acts = { installFile: vi.fn(), publish: vi.fn(), sources: vi.fn(), listings: vi.fn(), developer: vi.fn() };
    act(() => { render(h(LibraryMenu, { ...acts, account: true }), root); });
    const more = must(button("More Library actions"));
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    act(() => { more.click(); });
    expect(items()).toEqual(["Install from file…", "Publish…", "Catalogue sources", "My listings", "Developer settings"]);
    expect(items()).toEqual(LIBRARY_MENU.map((i) => i.text));
    press("Catalogue sources");
    expect(acts.sources).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    act(() => { more.click(); });
    press("Install from file…");
    expect(acts.installFile).toHaveBeenCalledTimes(1);
    expect(acts.publish).not.toHaveBeenCalled();
  });

  it("leaves Publish… and My listings out until a Portal account is connected", () => {
    const acts = { installFile: vi.fn(), publish: vi.fn(), sources: vi.fn(), listings: vi.fn(), developer: vi.fn() };
    act(() => { render(h(LibraryMenu, { ...acts, account: false }), root); });
    act(() => { must(button("More Library actions")).click(); });
    expect(items()).toEqual(["Install from file…", "Catalogue sources", "Developer settings"]);
  });

  it("puts the menu in the Library's bar in place of the header's row of buttons, and opens Install from file and the sources", async () => {
    vi.spyOn(api, "catalogWithStatus").mockResolvedValue({ entries: [], uncheckedUpdates: [] } as never);
    vi.spyOn(api, "apps").mockResolvedValue([]);
    const navigate = vi.fn();
    await act(async () => { render(h(LibraryPage, { params: { tab: "apps" }, navigate, openApp: vi.fn(), toast: vi.fn() }), root); });
    await flush();
    expect(root.querySelector(".lib-bar [data-testid='library-menu']")).not.toBeNull();
    expect(button("Install from file...")).toBeUndefined();
    expect(button("Developer")).toBeUndefined();
    press("More Library actions");
    press("Install from file…");
    expect(document.querySelector('[data-testid="pkg-drop"]')).not.toBeNull();
    press("Cancel");
    press("More Library actions");
    press("Catalogue sources");
    const dlg = must(document.querySelector('[data-testid="catalog-sources-dialog"]'));
    expect(dlg.querySelector('[data-source="local"]')?.textContent).toContain("Works offline");
    press("Accounts…");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "accounts" });
  });
});

describe("Catalogue sources (LIB-05)", () => {
  const rows: SourceRow[] = [
    { source: "local", label: "Mini", state: "builtin", count: 4, line: "4 built-in apps. They still list and install." },
    { source: "portal:acme", label: "Acme", state: "online", count: 2, line: "Up to date." },
    { source: "portal:lab", label: "Lab", state: "none", count: 0, line: "Offline. Nothing from it was saved on this device yet." },
  ];
  it("lists every source with where it stands, and Try again only on one that is offline", () => {
    const retry = vi.fn();
    act(() => { render(h(CatalogSourcesDialog, { rows, onRetry: retry, onClose: vi.fn(), goAccounts: vi.fn() }), root); });
    const li = [...document.querySelectorAll('[data-testid="catalog-sources-dialog"] li')];
    expect(li.map((l) => l.getAttribute("data-state"))).toEqual(["builtin", "online", "none"]);
    expect(li[1]?.textContent).toContain("Online");
    expect(must(li[0]).querySelector("button")).toBeNull();
    press("Try again");
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it.each(["dialog", "inline"] as const)("keeps the visible retry label in each source's accessible name (%s)", (surface) => {
    const retry = vi.fn();
    const offline = rows.map((row) => row.source === "portal:acme" ? { ...row, state: "none" as const, line: "Offline." } : row);
    act(() => {
      render(surface === "dialog"
        ? h(CatalogSourcesDialog, { rows: offline, onRetry: retry, onClose: vi.fn(), goAccounts: vi.fn() })
        : h(CatalogSources, { rows: offline, onRetry: retry }), root);
    });
    const controls = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Catalogue sources"] li button')];
    expect(controls.map((control) => control.textContent?.trim())).toEqual(["Try again", "Try again"]);
    expect(controls.map((control) => control.getAttribute("aria-label"))).toEqual(["Try again: Acme", "Try again: Lab"]);
    expect(retry).not.toHaveBeenCalled();
  });

  it.each(["recovered", "offline", "moved"] as const)("keeps the exact catalogue-source retry inside its dialog (%s)", async outcome => {
    const retry = vi.fn();
    const leave = vi.fn();
    const draw = (sourceRows: SourceRow[], busy = false) => render(h(CatalogSourcesDialog, {
      rows: sourceRows, busy, onRetry: () => { retry(); draw(rows, true); }, onClose: leave, goAccounts: leave,
    }), root);
    act(() => draw(rows));
    await flush();
    const section = must(document.querySelector('[data-testid="catalog-sources-dialog"]'));
    const lab = must(section.querySelector<HTMLElement>('li[data-source="portal:lab"]'));
    const trigger = must(lab.querySelector("button"));
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    await act(() => trigger.click());
    expect(retry).toHaveBeenCalledTimes(1);
    expect(trigger.disabled).toBe(true);
    expect(document.activeElement).toBe(lab);
    expect(section.querySelector('[role="status"]')?.textContent).toBe("Checking catalogue sources…");

    const done = must(button("Done"));
    if (outcome === "moved") done.focus();
    await act(() => draw(outcome === "offline" ? rows : rows.map((r) =>
      r.source === "portal:lab" ? { ...r, state: "online", count: 1, line: "Up to date." } : r)));
    expect(section.querySelector('[role="status"]')).toBeNull();
    expect(Boolean(lab.querySelector("button"))).toBe(outcome === "offline");
    expect(document.activeElement).toBe(outcome === "moved" ? done : lab);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(leave).not.toHaveBeenCalled();
  });
});

const offer = (o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId: "dev.buddy", name: "Terminal Buddy", from: "0.9.2", to: "1.0.0", added: [], policy: "click", locked: false, ...o });

describe("what an update is doing, in words (LIB-08)", () => {
  const NOW = 1_700_000_000_000;
  it("says Updating while it runs, a failure with the version kept after a failed try, and Updated for a while after", () => {
    expect(updateStatus({ name: "Terminal Buddy", offer: offer(), busy: true, now: NOW })).toEqual({ state: "busy", text: "Updating Terminal Buddy…" });
    expect(updateStatus({ name: "Terminal Buddy", offer: offer(), busy: false, failure: "The download could not be verified.", now: NOW }))
      .toEqual({ state: "failed", pill: "Update failed · Retry", why: "The download could not be verified.", still: "You are still on 0.9.2." });
    // The host's own word on the last try counts too.
    expect(updateStatus({ name: "Terminal Buddy", offer: offer({ error: "No space left." }), busy: false, now: NOW })?.state).toBe("failed");
    const recent = { from: "0.9.2", to: "1.0.0", at: NOW - 60_000 };
    expect(updateStatus({ name: "Terminal Buddy", busy: false, recent, now: NOW })).toEqual({ state: "updated", badge: "Updated", text: "0.9.2 → 1.0.0" });
    expect(updateStatus({ name: "Terminal Buddy", busy: false, recent, now: recent.at + UPDATED_FOR_MS })).toBeUndefined();
    expect(updateStatus({ name: "Terminal Buddy", offer: offer(), busy: false, now: NOW })).toBeUndefined();
  });

  it("shows Update failed · Retry with the version kept, and Retry runs the same one-click update; then Updated", async () => {
    const update = vi.spyOn(api, "updateApp").mockRejectedValueOnce(new Error("The download could not be verified."))
      .mockResolvedValueOnce({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    act(() => render(h("div", {},
      h(UpdateButton, { appId: "dev.buddy", offer: offer() }),
      h(UpdateStatus, { appId: "dev.buddy", name: "Terminal Buddy", offer: offer() })), root));
    press("Update available - click to update: Terminal Buddy");
    await flush();
    const status = () => root.querySelector<HTMLElement>('[data-testid="update-status"]');
    expect(status()?.dataset.state).toBe("failed");
    expect(button("Update failed · Retry")).toBeTruthy();
    expect(status()?.textContent).toContain("The download could not be verified. You are still on 0.9.2.");
    await act(async () => { must(button("Retry updating Terminal Buddy")).click(); });
    await flush();
    expect(update.mock.calls).toEqual([["dev.buddy", { version: "1.0.0" }], ["dev.buddy", { version: "1.0.0" }]]);
    expect(button("Retry updating Terminal Buddy")).toBeUndefined();
    expect(recentUpdates.value["dev.buddy"]).toMatchObject({ from: "0.9.2", to: "1.0.0" });
    act(() => { render(h(UpdateStatus, { appId: "dev.buddy", name: "Terminal Buddy" }), root); });
    expect(status()?.dataset.state).toBe("updated");
    expect(status()?.textContent).toContain("Updated");
    expect(status()?.textContent).toContain("0.9.2 → 1.0.0");
  });

  it.each([
    { name: "a later release", change: { to: "1.1.0" } },
    { name: "different bytes at the same version", change: { sha256: "b".repeat(64) } },
    { name: "another source", change: { source: "portal:fixture-other" } },
    { name: "a different installed version", change: { from: "0.9.3" } },
    { name: "the same offer in a different workspace", change: {}, switchWorkspace: true },
  ])("does not inherit a failed download for $name", async ({ change, switchWorkspace }) => {
    const original = offer({ source: "portal:fixture", sha256: "a".repeat(64) });
    const replacement = { ...original, ...change };
    const previousTree = contexts.peek();
    const workspaceA = "local:library-fixture-a", workspaceB = "local:library-fixture-b";
    const local = [{ id: workspaceA, name: "Fixture A" }, { id: workspaceB, name: "Fixture B" }];
    const activate = (workspace: string) => { contexts.value = { local, accounts: [], active: { workspace } }; };
    let refuse!: (error: Error) => void;
    const held = new Promise<Awaited<ReturnType<typeof api.updateApp>>>((_, reject) => { refuse = reject; });
    const update = vi.spyOn(api, "updateApp").mockReturnValueOnce(held)
      .mockResolvedValueOnce({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    const show = (value: UpdateOffer) => act(() => render(h("div", {},
      h(UpdateButton, { appId: value.appId, offer: value }),
      h(UpdateStatus, { appId: value.appId, name: value.name, offer: value })), root));
    const status = () => root.querySelector('[data-testid="update-status"]');
    const icon = () => must(root.querySelector<HTMLButtonElement>(".upd-btn"));
    const request = (value: UpdateOffer) => [value.appId, {
      version: value.to, expectedSource: value.source, expectedSha256: value.sha256,
    }];
    try {
      activate(workspaceA);
      show(original);
      await act(() => { icon().click(); });
      await act(() => { if (switchWorkspace) activate(workspaceB); });
      show(replacement);
      expect(icon().disabled).toBe(true);
      expect(status()?.textContent).toBe("Updating Terminal Buddy…");
      act(() => { icon().click(); });
      expect(update.mock.calls).toEqual([request(original)]);
      await act(async () => {
        refuse(new Error("The first download stopped."));
        await held.catch(() => {});
      });
      await flush();
      expect({
        label: icon().getAttribute("aria-label"),
        status: status()?.textContent,
        retry: !!button("Retry updating Terminal Buddy"),
      }).toEqual({
        label: "Update available - click to update: Terminal Buddy",
        status: undefined,
        retry: false,
      });
      expect(update.mock.calls).toEqual([request(original)]);

      await act(() => { activate(workspaceA); });
      show(original);
      expect(button("Retry updating Terminal Buddy")).toBeTruthy();
      expect(status()?.textContent).toContain("The first download stopped.");

      await act(() => { if (switchWorkspace) activate(workspaceB); });
      show(replacement);
      await act(() => { icon().click(); });
      await flush();
      expect(update.mock.calls).toEqual([request(original), request(replacement)]);
    } finally {
      await act(() => { render(null, root); contexts.value = previousTree; });
    }
  });

  it("shows a version-neutral running status", () => {
    updatingApps.value = new Set(["dev.buddy"]);
    act(() => { render(h(UpdateStatus, { appId: "dev.buddy", name: "Terminal Buddy", offer: offer() }), root); });
    expect(root.querySelector('[data-testid="update-status"]')?.textContent).toBe("Updating Terminal Buddy…");
  });

  it("notes an update finished from a review too, and nothing without a version", () => {
    noteUpdated("a", undefined);
    expect(recentUpdates.value).toEqual({});
    noteUpdated("a", "2.0.0", "1.0.0", 5);
    expect(recentUpdates.value.a).toMatchObject({ to: "2.0.0", from: "1.0.0", at: 5 });
  });
});
