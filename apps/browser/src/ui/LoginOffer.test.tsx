// Flow BRW-31: the saved-login offer beside the address and its list. Nothing is asked of the Vault until the list opens; a pick
// fills the page through the Vault; Not now stops the offer on this page.
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.fn();
const fill = vi.fn();
const status = vi.fn();
const toast = vi.fn();
const pages = signal<Record<string, { wvId?: string }>>({ t1: { wvId: "wv1" } });
const dismissLoginOffer = vi.fn();
const release = vi.fn();
vi.mock("../mini", () => ({ mini: { vault: { list, fill, status }, ui: { toast } } }));
vi.mock("../pages", () => ({ pages }));
vi.mock("../loginOffer", () => ({ dismissLoginOffer, holdLoginOffer: () => release }));
vi.mock("../shell", () => ({ occlude: () => () => {} }));

const { LoginOfferChip, LoginOfferPanel } = await import("./LoginOffer");
const offer = { tabId: "t1", url: "https://northwind.example/login", host: "northwind.example", field: "username" as const };

let root: HTMLDivElement;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string) => [...document.body.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((b) => b.textContent?.includes(name));
beforeEach(() => { root = document.createElement("div"); document.body.append(root); list.mockReset(); fill.mockReset(); status.mockReset(); toast.mockReset(); dismissLoginOffer.mockReset(); release.mockReset(); });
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
    // PL-25: Vault waits for the person's approval, so the list says so, politely, until the fill settles.
    expect(document.body.querySelector("[role=status][aria-live=polite]")?.textContent).toBe("Waiting for your approval…");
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
      expect(document.body.querySelector("[role=status]")?.textContent).toBe("");
      fill.mockResolvedValue(undefined);
      await act(async () => { button("Northwind")?.click(); });
      await settle();
      expect(heard).toEqual([[offer.tabId, "northwind.example"]]);
    } finally { stop(); }
  });

  it("says when there is no saved login, or when the Vault refused", async () => {
    let listed!: (v: unknown[]) => void;
    list.mockReturnValueOnce(new Promise<unknown[]>((r) => { listed = r; }));
    await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose: vi.fn() }), root); });
    expect(document.body.querySelector("[role=status][aria-live=polite]")?.textContent).toBe("Looking in Vault. Waiting for your approval…");
    await act(async () => { listed([]); });
    await settle();
    expect(document.body.querySelector("[role=status]")?.textContent).toBe("");
    expect(document.body.textContent).toContain("No saved login for northwind.example");
    render(null, root);
    list.mockRejectedValueOnce(Object.assign(new Error("no"), { code: "capability_not_granted" }));
    await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose: vi.fn() }), root); });
    await settle();
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("Allow it in Library › Installed");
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

describe("Vault asks the person each time (CR SEC2)", () => {
  const alert = () => document.body.querySelector("[role=alert]")?.textContent;
  const open = async () => { await act(async () => { render(h(LoginOfferPanel, { offer, x: 0, y: 0, onClose: vi.fn() }), root); }); await settle(); };

  it("asks nobody when Vault's status says it is empty or locked", async () => {
    status.mockResolvedValueOnce({ locked: false, count: 0 });
    await open();
    expect(list).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("No saved login for northwind.example");
    render(null, root);
    status.mockResolvedValueOnce({ locked: true, count: 0 });
    await open();
    expect(list).not.toHaveBeenCalled();
    expect(alert()).toBe("Vault is locked. Unlock it in Vault to use a saved login.");
    expect(document.body.textContent).not.toContain("No saved login");
    expect(button("Retry saved logins")).toBeUndefined();
  });

  it("a declined list says so plainly; one nobody answered in time can be asked again", async () => {
    status.mockResolvedValue({ locked: false, count: 2 });
    list.mockRejectedValueOnce(Object.assign(new Error("The request was denied."), { code: "request_denied" }));
    await open();
    expect(alert()).toBe("The request to use Vault was declined, so Vault didn’t share saved logins.");
    expect(button("Retry saved logins")).toBeUndefined();
    render(null, root);
    list.mockRejectedValueOnce(Object.assign(new Error("Nobody answered the request in time."), { code: "request_expired" }));
    list.mockResolvedValueOnce([{ id: "v1", title: "Northwind" }]);
    await open();
    expect(alert()).toBe("Nobody answered Vault’s request in time, so Vault didn’t share saved logins.");
    await act(async () => { button("Retry saved logins")?.click(); });
    await settle();
    expect(button("Northwind")).toBeDefined();
    expect(alert()).toBeUndefined();
  });

  it("a fill for another site (forbidden) or a declined fill keeps the list open and says why, filling nothing", async () => {
    list.mockResolvedValue([{ id: "v1", title: "Northwind" }]);
    fill.mockRejectedValueOnce(Object.assign(new Error("This login is saved for harbour.example, not for the page that is open."), { code: "forbidden" }));
    fill.mockRejectedValueOnce(Object.assign(new Error("The request was denied."), { code: "request_denied" }));
    await open();
    await act(async () => { button("Northwind")?.click(); });
    await settle();
    expect(alert()).toBe("This login is saved for harbour.example, not for the page that is open.");
    await act(async () => { button("Northwind")?.click(); });
    await settle();
    expect(alert()).toBe("The request to use Vault was declined, so the login wasn’t filled.");
    expect(document.body.querySelector("[role=status]")?.textContent).toBe("");
    expect(toast).not.toHaveBeenCalled();
    expect(button("Northwind")).toBeDefined();
  });
});
