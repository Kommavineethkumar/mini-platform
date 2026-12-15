// Flow BRW-31: the saved-login offer beside the address and its list. Nothing is asked of the Vault until the list opens; a pick
// fills the page through the Vault; Not now stops the offer on this page.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.fn();
const fill = vi.fn();
const toast = vi.fn();
const pages = signal<Record<string, { wvId?: string }>>({ t1: { wvId: "wv1" } });
const dismissLoginOffer = vi.fn();
const release = vi.fn();
vi.mock("../mini", () => ({ mini: { vault: { list, fill }, ui: { toast } } }));
vi.mock("../pages", () => ({ pages }));
vi.mock("../loginOffer", () => ({ dismissLoginOffer, holdLoginOffer: () => release }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));

const { LoginOfferChip, LoginOfferPanel } = await import("./LoginOffer");
const offer = { tabId: "t1", url: "https://northwind.example/login", host: "northwind.example", field: "username" as const };

let root: HTMLDivElement;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string) => [...document.body.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => b.textContent?.includes(name));
beforeEach(() => { root = document.createElement("div"); document.body.append(root); list.mockReset(); fill.mockReset(); toast.mockReset(); dismissLoginOffer.mockReset(); release.mockReset(); });
afterEach(() => { render(null, root); root.remove(); });

describe("saved-login offer (BRW-31)", () => {
  it("the chip names the site and opens the list, without asking the Vault", async () => {
    const onOpen = vi.fn();
    await act(async () => { render(h(LoginOfferChip, { offer, active: false, onOpen }), root); });
    const chip = root.querySelector<HTMLElement>(".login-chip");
    expect(chip?.textContent).toContain("Use saved login");
    expect(chip?.getAttribute("aria-label") ?? chip?.title).toContain("northwind.example");
    chip?.click();
    expect(onOpen).toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("lists the site's logins and fills the one picked into this page", async () => {
    list.mockResolvedValue([{ id: "v1", title: "Northwind", username: "sam@harbour.example" }]);
    fill.mockResolvedValue(undefined);
    const onClose = vi.fn();
    await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose }), root); });
    await settle();
    expect(list).toHaveBeenCalledWith({ site: "northwind.example" });
    expect(document.body.textContent).toContain("sam@harbour.example");
    await act(async () => { button("Northwind")?.click(); });
    await settle();
    expect(fill).toHaveBeenCalledWith({ webviewId: "wv1", itemId: "v1" });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining("the model never sees it"));
    expect(onClose).toHaveBeenCalled();
  });

  it("asks Vault to fill only once while the same choice is pending", async () => {
    let finish!: () => void;
    list.mockResolvedValue([{ id: "fixture", title: "Example login" }]);
    fill.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const onClose = vi.fn();
    await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose }), root); });
    await settle();
    const choice = button("Example login") as HTMLElement;
    await act(() => { choice.click(); choice.click(); });
    const attempts = fill.mock.calls.length;
    await act(async () => { finish(); });
    expect(attempts).toBe(1);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not close a newer login panel when a dismissed fill finishes", async () => {
    let finish = () => {};
    fill.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    list.mockResolvedValueOnce([{ id: "fixture-one", title: "First fixture" }]);
    list.mockResolvedValueOnce([{ id: "fixture-two", title: "Next fixture" }]);
    const close = vi.fn();
    const show = (current: typeof offer) => act(() => render(h(LoginOfferPanel, { offer: current, x: 0, y: 0, onClose: close }), root));
    try {
      await show(offer);
      await settle();
      await act(() => button("First fixture")?.click());
      expect(fill).toHaveBeenCalledOnce();
      await act(() => button("Not now")?.click());
      await act(() => render(null, root));
      await show({ ...offer, host: "next.fixture.invalid", url: "https://next.fixture.invalid/sign-in" });
      await settle();
      await act(async () => finish());
      expect(close).toHaveBeenCalledOnce();
      expect(toast).not.toHaveBeenCalled();
      expect(button("Next fixture")).toBeDefined();
    } finally { finish(); }
  });

  it("says a fill went through as a sign-in for this tab and site (Look again keeps the site no more), and a failed one does not", async () => {
    const { onSignedIn } = await import("../signIns");
    const heard: [string, string][] = [];
    const stop = onSignedIn((tabId, host) => heard.push([tabId, host]));
    try {
      list.mockResolvedValue([{ id: "v1", title: "Northwind" }]);
      fill.mockRejectedValueOnce(new Error("The Vault is locked."));
      await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose: vi.fn() }), root); });
      await settle();
      await act(async () => { button("Northwind")?.click(); });
      await settle();
      expect(heard).toEqual([]);
      fill.mockResolvedValue(undefined);
      await act(async () => { button("Northwind")?.click(); });
      await settle();
      expect(heard).toEqual([[offer.tabId, "northwind.example"]]);
    } finally { stop(); }
  });

  it("says when there is no saved login, or when the Vault refused", async () => {
    list.mockResolvedValueOnce([]);
    await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose: vi.fn() }), root); });
    await settle();
    expect(document.body.textContent).toContain("No saved login for northwind.example");
    render(null, root);
    list.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "capability_not_granted" }));
    await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose: vi.fn() }), root); });
    await settle();
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("Allow it in Settings");
    expect(button("Retry saved logins")).toBeUndefined();
  });

  it("retries a failed list explicitly, without closing the offer or filling anything", async () => {
    list.mockRejectedValueOnce(new Error("Vault is temporarily unavailable."));
    list.mockResolvedValueOnce([{ id: "fixture", title: "Fixture login" }]);
    const onClose = vi.fn();
    await act(() => render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose }), root));
    await settle();
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("Vault is temporarily unavailable.");
    expect(document.body.textContent).not.toContain("No saved login");
    const retry = button("Retry saved logins");
    expect(retry).toBeDefined();
    await act(() => { retry?.click(); retry?.click(); });
    await settle();
    expect(list.mock.calls).toEqual([[{ site: offer.host }], [{ site: offer.host }]]);
    expect(button("Fixture login")).toBeDefined();
    expect(document.body.querySelector("[role=alert]")).toBeNull();
    expect(fill).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  const startHeldRetry = async (close = vi.fn()) => {
    type FixtureChoice = { id: string; title: string };
    let resolve!: (entries: FixtureChoice[]) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<FixtureChoice[]>((yes, no) => { resolve = yes; reject = no; });
    const deferred = { resolve, reject };
    list.mockRejectedValueOnce(new Error("Fixture listing unavailable")).mockReturnValueOnce(promise);
    await act(() => render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose: close }), root));
    await settle();
    const retry = button("Retry saved logins")!;
    retry.focus();
    expect(document.activeElement).toBe(retry);
    return { retry, deferred, close };
  };

  it("keeps the same focused read-only retry pending, then lets the user reach the recovered choice", async () => {
    const { retry, deferred, close } = await startHeldRetry();
    try {
      await act(() => { retry.click(); retry.click(); });
      expect(document.activeElement).toBe(retry);
      expect(button("Retry saved logins")).toBe(retry);
      expect(retry.getAttribute("aria-disabled")).toBe("true");
      expect(document.body.querySelector('[role="status"]')?.textContent).toContain("Looking in Vault");
      expect(list.mock.calls).toEqual([[{ site: offer.host }], [{ site: offer.host }]]);
    } finally { await act(async () => deferred.resolve([{ id: "fixture-choice", title: "Fixture choice" }])); }
    await settle();
    expect(button("Retry saved logins")).toBeUndefined();
    expect(document.activeElement?.textContent).toBe("Saved logins for northwind.example");
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(fill).not.toHaveBeenCalled();
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(button("Fixture choice"));
    expect(fill).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it("leaves the same focusable Retry on a second temporary failure", async () => {
    const { retry, deferred } = await startHeldRetry();
    await act(() => retry.click());
    await act(async () => deferred.reject(new Error("Fixture still unavailable")));
    await settle();
    expect(button("Retry saved logins")).toBe(retry);
    expect(document.activeElement).toBe(retry);
    expect(retry.hasAttribute("aria-disabled")).toBe(false);
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("Fixture still unavailable");
    expect(list).toHaveBeenCalledTimes(2);
    expect(fill).not.toHaveBeenCalled();
  });

  it.each(["empty", "access refused"] as const)("moves owned Retry focus to the confirmed non-action result (%s)", async outcome => {
    const { retry, deferred } = await startHeldRetry();
    await act(() => retry.click());
    if (outcome === "empty") await act(async () => deferred.resolve([]));
    else await act(async () => deferred.reject(Object.assign(new Error("not permitted"), { code: "capability_not_granted" })));
    await settle();
    expect(button("Retry saved logins")).toBeUndefined();
    const message = document.body.querySelector(outcome === "empty" ? '[role="status"]' : '[role="alert"]');
    expect(message?.textContent).toContain(outcome === "empty" ? "No saved login" : "Allow it in Settings");
    expect(document.activeElement).toBe(message);
    expect(fill).not.toHaveBeenCalled();
  });

  it.each(["moved focus", "replaced popup"] as const)("does not steal focus from an old Retry outcome (%s)", async change => {
    const { retry, deferred } = await startHeldRetry();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      await act(() => retry.click());
      if (change === "replaced popup") {
        list.mockResolvedValueOnce([]);
        const current = { ...offer, url: "https://other.fixture.invalid/login", host: "other.fixture.invalid" };
        await act(() => render(h(LoginOfferPanel, { offer: current, x: 0, y: 0, onClose: vi.fn() }), root));
        await settle();
      }
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(async () => deferred.resolve([{ id: "original-fixture", title: "Original fixture choice" }]));
      await settle();
      expect(document.activeElement).toBe(outside);
      if (change === "replaced popup") expect(button("Original fixture choice")).toBeUndefined();
      expect(fill).not.toHaveBeenCalled();
    } finally { outside.remove(); deferred.resolve([]); }
  });

  it("Not now closes the list and stops the offer on this page; closing releases the hold", async () => {
    list.mockResolvedValue([]);
    const onClose = vi.fn();
    await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose }), root); });
    await settle();
    await act(async () => { button("Not now")?.click(); });
    expect(onClose).toHaveBeenCalled();
    expect(dismissLoginOffer).toHaveBeenCalled();
    render(null, root);
    expect(release).toHaveBeenCalled();
  });
});
