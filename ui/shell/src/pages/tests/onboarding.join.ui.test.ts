// @vitest-environment happy-dom
// The join step, rendered: keyboard and focus, the paste button, the offline panel, the 6 s slow line, and a retry after
// going offline and coming back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../../api/client";
import { need } from "./need";
import { OnboardingPage } from "../onboarding";
import { PROGRESS_KEY } from "../onboarding/logic";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* none */ }
  // The shell's background loads (layout, requests, sessions) are not under test: they fail quietly instead of reaching a port.
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
  vi.stubGlobal("WebSocket", class { onmessage?: unknown; onopen?: unknown; onclose?: unknown; onerror?: unknown; close() {} });
});
afterEach(() => {
  render(null, root); root.remove(); document.body.innerHTML = "";
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  for (const k of ["clipboard", "onLine"]) delete (navigator as unknown as Record<string, unknown>)[k];
});

const text = () => document.body.textContent ?? "";
const button = (label: string | RegExp) => [...document.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? "")));
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(() => { (el as HTMLElement).click(); }); };
const settle = async (ms = 20) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const input = (name: string) => {
  const el = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!el) throw new Error(`Missing field: ${name}`);
  return el;
};
const fill = async (name: string, value: string) => { await act(() => { const i = input(name); i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (el: Element, k: string) => { await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const setNavigator = (k: "clipboard" | "onLine", value: unknown) => Object.defineProperty(navigator, k, { configurable: true, value });

function mockHost() {
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "local:ws_1", name: "My Workspace" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "status").mockResolvedValue({ version: "1", role: "x", profile: "p", uptimeMs: 1, portals: [] });
  vi.spyOn(api, "providers").mockResolvedValue([] as never);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "dpStatus").mockResolvedValue({ state: "ready", recoveryPending: false } as never);
  vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: false });
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "updateLocalWorkspace").mockResolvedValue(undefined as never);
  vi.spyOn(api, "seedWorkspace").mockResolvedValue({ id: "local:ws_1", name: "Personal", folder: "/p" });
  vi.spyOn(api, "discoverProviders").mockResolvedValue({ envKeys: [], local: [] } as never);
  vi.spyOn(api, "autoConnectProvider").mockResolvedValue(undefined as never);
  vi.spyOn(api, "localPortal").mockResolvedValue({ running: false, dataDir: "", listenUrl: "" } as never);
  vi.spyOn(api, "createLocalWorkspace").mockResolvedValue({ id: "local:ws_2", name: "x" });
}

/** Welcome, Get started, the workspace name, then the team step: pick "Join my organisation" and Continue. */
async function openJoin() {
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
  await click(button(/^Get started/));
  await click(button("Continue"));
  await settle();
  await click(root.querySelector('[data-mode="org"] button'));
  await click(button("Continue"));
  await settle();
}

const INVITE = "https://team.example.test/invite/abcdefghijklmnop1234";
const wrongPassword = () => new HostError(401, { code: "unauthenticated", message: "Email or password is incorrect.", detail: { portalStatus: 401 } } as never);

describe("join step: focus and keyboard", () => {
  it("puts focus on the first field when the step opens", async () => {
    mockHost();
    await openJoin();
    expect(text()).toContain("Join your organisation");
    expect(document.activeElement).toBe(input("invite"));
  });

  it("moves focus to the first invalid field when Enter is pressed on an incomplete form, and does not send", async () => {
    mockHost();
    const connect = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "a" });
    await openJoin();
    await fill("invite", INVITE);
    await key(input("invite"), "Enter");
    expect(connect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input("name"));
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/your name/i);
  });

  it("Enter in any field sends a valid form", async () => {
    mockHost();
    const connect = vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await openJoin();
    await fill("invite", INVITE);
    await fill("name", "Sam");
    await fill("email", "sam@example.test");
    await fill("password", "hunter2-hunter2");
    await key(input("email"), "Enter");
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0]?.[0]).toMatchObject({ portalUrl: "https://team.example.test", inviteToken: "abcdefghijklmnop1234" });
  });

  it("announces a wrong password next to the field, moves focus to it, and keeps what was typed", async () => {
    mockHost();
    vi.spyOn(api, "connectAccount").mockRejectedValue(wrongPassword());
    await openJoin();
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await key(input("password"), "Enter");
    await settle();
    const alert = [...document.querySelectorAll('[role="alert"]')].find((a) => /email or password is wrong/.test(a.textContent ?? ""));
    expect(alert).toBeTruthy();
    expect(document.activeElement).toBe(input("password"));
    expect(input("password").value).toBe("hunter2-hunter2");
    expect(input("email").value).toBe("sam@example.test");
  });

  it("marks email and password invalid for a wrong password, pointing at the message, and clears the marks on edit", async () => {
    mockHost();
    vi.spyOn(api, "connectAccount").mockRejectedValue(wrongPassword());
    await openJoin();
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await key(input("password"), "Enter");
    await settle();
    const note = need([...document.querySelectorAll('[role="alert"]')].find((a) => /email or password is wrong/.test(a.textContent ?? "")), "the wrong-password alert");
    expect(note.id).toBeTruthy();
    for (const n of ["email", "password"]) {
      expect(input(n).getAttribute("aria-invalid")).toBe("true");
      expect(input(n).getAttribute("aria-describedby")?.split(" ")).toContain(note.id);
    }
    expect(input("invite").getAttribute("aria-invalid")).toBeNull();
    await fill("email", "sam2@example.test");
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(input("email").getAttribute("aria-describedby") ?? "").not.toContain(note.id);
  });

  it("marks no field when the error names none (a bare network failure)", async () => {
    mockHost();
    vi.spyOn(api, "connectAccount").mockRejectedValue(new TypeError("Failed to fetch"));
    await openJoin();
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await key(input("password"), "Enter");
    await settle();
    const bad = [...document.querySelectorAll('[aria-invalid="true"]')].map((e) => (e as HTMLInputElement).name);
    expect(bad).toEqual([]);
  });

  it("Escape cancels the check in flight, keeps what was typed, and does not leave onboarding", async () => {
    mockHost();
    const connect = vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await openJoin();
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await key(input("password"), "Enter");
    expect(text()).toContain("Checking the portal");
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { need(document.activeElement, "a focused element").dispatchEvent(esc); });
    expect(esc.defaultPrevented).toBe(true);
    expect(text()).not.toContain("Checking the portal");
    expect(text()).toContain("Join your organisation");
    expect(input("password").value).toBe("hunter2-hunter2");
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("Escape does nothing when no check is in flight", async () => {
    mockHost();
    await openJoin();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { need(document.activeElement, "a focused element").dispatchEvent(esc); });
    expect(esc.defaultPrevented).toBe(false);
    expect(text()).toContain("Join your organisation");
  });

  it("reaches Cancel by keyboard (a real, tabbable button) and returns focus to a field after it", async () => {
    mockHost();
    vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await openJoin();
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await key(input("password"), "Enter");
    const cancel = need(button("Cancel"), "the Cancel button");
    expect(cancel).toBeTruthy();
    expect(cancel.tabIndex).toBeGreaterThanOrEqual(0);
    expect(cancel.disabled).toBe(false);
    cancel.focus();
    await click(cancel);
    expect(button("Cancel")).toBeUndefined();
    expect(document.activeElement).toBeInstanceOf(HTMLInputElement);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("traps focus nowhere: every control on the step is a tabbable element, none has a positive tabindex", async () => {
    mockHost();
    await openJoin();
    const bad = [...document.querySelectorAll("[tabindex]")].filter((el) => Number((el as HTMLElement).getAttribute("tabindex")) > 0);
    expect(bad).toEqual([]);
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
  });
});

describe("join step: Paste invite link", () => {
  const withClipboard = (readText: () => Promise<string>) => setNavigator("clipboard", { readText });

  it("fills the invite and the portal address from an https invite link, reading the clipboard only on click", async () => {
    mockHost();
    const readText = vi.fn().mockResolvedValue(INVITE);
    withClipboard(readText);
    await openJoin();
    expect(readText).not.toHaveBeenCalled();
    await click(button("Paste invite link"));
    await settle();
    expect(readText).toHaveBeenCalledTimes(1);
    expect(input("invite").value).toBe(INVITE);
    expect(input("portal").value).toBe("https://team.example.test");
  });

  it("fills both from a mini:// link", async () => {
    mockHost();
    withClipboard(vi.fn().mockResolvedValue("mini://join?portal=https%3A%2F%2Facme.mini.host&token=zyxwvutsrqponmlk9876"));
    await openJoin();
    await click(button("Paste invite link"));
    await settle();
    expect(input("invite").value).toContain("mini://join");
    expect(input("portal").value).toBe("https://acme.mini.host");
  });

  it("says so when the clipboard holds something that is not an invite, and changes nothing", async () => {
    mockHost();
    withClipboard(vi.fn().mockResolvedValue("see you at lunch"));
    await openJoin();
    await fill("invite", "");
    await click(button("Paste invite link"));
    await settle();
    expect(text()).toContain("The clipboard does not hold an invite link.");
    expect(input("invite").value).toBe("");
  });

  it("points to the field when the clipboard read is refused", async () => {
    mockHost();
    withClipboard(vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError")));
    await openJoin();
    await click(button("Paste invite link"));
    await settle();
    expect(text()).toContain("Mini could not read the clipboard. Paste the link into the field instead.");
    expect(document.querySelector('[role="status"]')?.textContent).toContain("could not read the clipboard");
  });

  it("hides the button when there is no clipboard API", async () => {
    mockHost();
    setNavigator("clipboard", undefined);
    await openJoin();
    expect(button("Paste invite link")).toBeUndefined();
    expect(input("invite")).toBeTruthy();
  });
});

describe("join step: offline panel and retry", () => {
  it("shows the offline panel with Try again, keeps the fields, and removes the panel once online", async () => {
    mockHost();
    setNavigator("onLine", false);
    await openJoin();
    expect(text()).toContain("You are offline");
    await fill("invite", INVITE);
    const again = need(button("Try again"), "the Try again button");
    expect(again).toBeTruthy();
    expect(again.tabIndex).toBeGreaterThanOrEqual(0);
    await click(again);
    expect(text()).toContain("You are offline");
    setNavigator("onLine", true);
    await click(button("Try again"));
    expect(text()).not.toContain("You are offline");
    expect(input("invite").value).toBe(INVITE);
  });

  it("offline, then back online: the failed attempt's error goes, the password is still there, and the next click sends the request", async () => {
    mockHost();
    const connect = vi.spyOn(api, "connectAccount")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ id: "a" });
    await openJoin();
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await click(button("Join and register"));
    await settle();
    expect(text()).toContain("cannot reach its host");
    expect(input("password").value).toBe("hunter2-hunter2");
    setNavigator("onLine", false);
    await act(() => { window.dispatchEvent(new Event("offline")); });
    expect(text()).toContain("You are offline");
    setNavigator("onLine", true);
    await act(() => { window.dispatchEvent(new Event("online")); });
    expect(text()).not.toContain("You are offline");
    expect(text()).not.toContain("cannot reach its host");
    expect(input("password").value).toBe("hunter2-hunter2");
    await click(button("Join and register"));
    expect(connect).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
  });
});

describe("join step: the 6 second line", () => {
  it("says Checking the portal at once and the longer line after 6 s", async () => {
    mockHost();
    await openJoin();
    vi.useFakeTimers();
    vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await click(button("Join and register"));
    expect(text()).toContain("Checking the portal");
    expect(text()).not.toContain("Still waiting for the portal");
    await act(() => { vi.advanceTimersByTime(5900); });
    expect(text()).not.toContain("Still waiting for the portal");
    await act(() => { vi.advanceTimersByTime(200); });
    expect(text()).toContain("Still waiting for the portal. You can cancel and check the address.");
    expect(button("Cancel")).toBeTruthy();
  });
});

describe("choice steps: focus and keyboard", () => {
  const openTeam = async () => {
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
    await click(button(/^Get started/));
    await click(button("Continue"));
    await settle();
  };
  const radios = () => [...document.querySelectorAll<HTMLElement>('[role="radio"]')];

  it("focuses the selected choice when a choice step opens, and announces the heading", async () => {
    mockHost();
    await openTeam();
    const checked = need(radios().find((r) => r.getAttribute("aria-checked") === "true"), "a checked radio");
    expect(checked).toBeTruthy();
    expect(document.activeElement).toBe(checked);
    expect(document.querySelector('[data-onb-announce]')?.textContent).toContain("Working with a team");
  });

  it("moves the choice at once with the arrow keys", async () => {
    mockHost();
    await openTeam();
    const before = radios().findIndex((r) => r.getAttribute("aria-checked") === "true");
    await key(need(document.activeElement, "a focused element"), "ArrowDown");
    const after = radios().findIndex((r) => r.getAttribute("aria-checked") === "true");
    expect(after).toBe((before + 1) % radios().length);
    expect(document.activeElement).toBe(radios()[after]);
  });

  it("Enter on a focused choice continues", async () => {
    mockHost();
    await openTeam();
    await key(need(document.activeElement, "a focused element"), "Enter");
    await settle();
    expect(document.querySelector('[role="radio"]')).toBeNull();
    expect(text()).not.toContain("Working with a team");
  });

  const withWidth = (wide: boolean) =>
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("min-width: 721px") ? wide : false, media: q, addEventListener() {}, removeEventListener() {} }));

  it("shows the steps as a left rail at 721 px and wider", async () => {
    withWidth(true);
    mockHost();
    await openTeam();
    expect(document.querySelector(".onb-card")?.classList.contains("has-rail")).toBe(true);
    expect(document.querySelector('.stepper[data-orientation="vertical"]')).not.toBeNull();
  });

  it("keeps the horizontal steps at 720 px and below", async () => {
    withWidth(false);
    mockHost();
    await openTeam();
    expect(document.querySelector(".onb-card")?.classList.contains("has-rail")).toBe(false);
    expect(document.querySelector('.stepper[data-orientation="vertical"]')).toBeNull();
  });

  it("marks only the selected choice card with a check mark", async () => {
    mockHost();
    await openTeam();
    const cards = [...document.querySelectorAll(".onb-mode-card")];
    expect(cards.length).toBeGreaterThan(1);
    const on = cards.filter((c) => c.getAttribute("data-on") === "true" || c.classList.contains("on"));
    expect(on.length).toBe(1);
    expect(on[0]?.querySelector(".onb-pick")).not.toBeNull();
    expect(on[0]?.querySelector('[role="radio"]')?.getAttribute("aria-checked")).toBe("true");
  });
});
