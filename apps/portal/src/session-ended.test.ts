// @vitest-environment happy-dom
// A session that ends while the admin app is open: the person gets a button into Settings › Accounts and a Try again.
import { h, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isSessionEnded, PortalError } from "./host";
import { bootErrorFor } from "./session";
import { openAccountsSettings, SessionEnded } from "./SessionEnded";

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); });
const button = (name: RegExp) => [...root.querySelectorAll("button")].find((b) => name.test(b.textContent ?? "")) as HTMLButtonElement;
const mount = (el: VNode<any>) => { document.body.appendChild(root); act(() => render(el, root)); };

describe("isSessionEnded", () => {
  it("knows the portal's code, a 401 and its own wording", () => {
    expect(isSessionEnded(new PortalError("unauthenticated", "x"))).toBe(true);
    expect(isSessionEnded({ status: 401, message: "" })).toBe(true);
    expect(isSessionEnded(new Error("Sign in again: your session is missing or expired."))).toBe(true);
    expect(isSessionEnded(new PortalError("forbidden", "Not allowed", 403))).toBe(false);
    expect(isSessionEnded(new Error("Mini cannot reach the portal"))).toBe(false);
    expect(isSessionEnded(null)).toBe(false);
  });
  it("marks the boot error signed out only for those", () => {
    expect(bootErrorFor(new PortalError("unauthenticated", "x", 401)).signedOut).toBe(true);
    expect(bootErrorFor(new PortalError("timeout", "x")).signedOut).toBeUndefined();
  });
});

describe("SessionEnded", () => {
  it("asks the shell to open Settings > Accounts", () => {
    const open = vi.fn();
    mount(h(SessionEnded, { onRetry: () => {}, open }));
    act(() => button(/Open Settings/).click());
    expect(open).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "accounts" } });
    expect(root.textContent).not.toContain("did not open");
  });
  it("says where to go when the host refuses", () => {
    mount(h(SessionEnded, { onRetry: () => {}, open: () => { throw new Error("no host"); } }));
    act(() => button(/Open Settings/).click());
    expect(root.textContent).toContain("Choose the account menu in the sidebar, then Settings, then Accounts");
  });
  it("Try again re-checks the session", () => {
    const retry = vi.fn();
    mount(h(SessionEnded, { onRetry: retry, open: vi.fn() }));
    act(() => button(/Try again/).click());
    expect(retry).toHaveBeenCalledTimes(1);
  });
  it("openAccountsSettings reports failure", () => {
    expect(openAccountsSettings(() => { throw new Error("x"); })).toBe(false);
    expect(openAccountsSettings(() => {})).toBe(true);
  });
});
