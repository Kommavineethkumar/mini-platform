// @vitest-environment happy-dom
// The join step, rendered: keyboard and focus, the paste button, the offline panel, the 6 s slow line, and a retry after
// going offline and coming back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../../api/client";
import { refreshContexts } from "../../state/store";
import { need } from "./need";
import { OnboardingPage } from "../onboarding";
import { PROGRESS_KEY, teamDestinations } from "../onboarding/logic";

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
  vi.spyOn(api, "refreshAccount").mockImplementation(async id => {
    const account = (await api.contexts()).accounts.find(row => row.id === id);
    if (!account) throw new Error("Fixture account unavailable");
    return account;
  });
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

  it("rapid Enter presses in a field send a valid form only once", async () => {
    mockHost();
    const connect = vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    await openJoin();
    await fill("invite", INVITE);
    await fill("name", "Sam");
    await fill("email", "sam@example.test");
    await fill("password", "hunter2-hunter2");
    await act(() => {
      for (let i = 0; i < 2; i++) input("email").dispatchEvent(new KeyboardEvent("keydown", { key:"Enter", bubbles:true, cancelable:true }));
    });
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

  it.each(["sign-in reply", "workspace check"] as const)("Back fences a late %s without switching workspaces", async (phase) => {
    mockHost();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/api/v1/apps?")) return new Response("[]", { headers: { "Content-Type": "application/json" } });
      throw new TypeError("Failed to fetch");
    }));
    const workspace = { account:"acct_late", org:"late", workspace:"acct_late/ws_team" };
    const previous = { workspace:"local:ws_1" };
    const local = [{ id:previous.workspace, name:"Personal" }];
    const account = { id:workspace.account, status:"online", portalUrl:"https://team.example.test",
      user:{ id:"u_joined", email:"sam@example.test", name:"Sam" },
      orgs:[{ id:workspace.org, name:"Team", role:"member", workspaces:[{ id:workspace.workspace, name:"Work" }] }] };
    let connected = false;
    let waitingForContexts = false;
    const settled = () => ({ local, accounts:connected ? [account] : [], active:previous }) as Awaited<ReturnType<typeof api.contexts>>;
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    vi.mocked(api.contexts).mockImplementation(async () => {
      if (phase === "workspace check" && connected) { waitingForContexts = true; await gate; }
      return settled();
    });
    const connect = vi.spyOn(api, "connectAccount").mockImplementation(async () => {
      if (phase === "sign-in reply") await gate;
      connected = true; return { id:account.id };
    });
    const change = vi.spyOn(api, "setActive").mockResolvedValue(workspace);
    const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
    await act(async () => { await refreshContexts(); });
    await openJoin();
    await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
    await click(button("Join and register"));
    if (phase === "workspace check") await vi.waitFor(() => expect(waitingForContexts).toBe(true));
    expect(connect).toHaveBeenCalledTimes(1);
    await click(button("Back"));
    expect(root.querySelector("h1")?.textContent).not.toContain("Join your organisation");
    const aborted = connect.mock.calls[0]?.[1]?.signal?.aborted;
    release();
    await settle();
    expect(change).not.toHaveBeenCalled();
    if (phase === "sign-in reply") expect(aborted).toBe(true);
    expect(rules).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}")).toMatchObject({ step:"team" });
    expect(localStorage.getItem(PROGRESS_KEY)).not.toContain(account.id);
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

  it("keeps the newest typed invite when a clipboard read finishes late", async () => {
    mockHost();
    const connect = vi.spyOn(api, "connectAccount");
    let finish = (_value: string) => {};
    const readText = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    withClipboard(readText);
    await openJoin();
    await click(button("Paste invite link"));
    const recent = "https://new-team.example.test/invite/9876543210zyxwvutsrq";
    await fill("invite", recent);
    await act(async () => { finish(INVITE); });
    expect(input("invite").value).toBe(recent);
    expect(input("portal").value).toBe("https://new-team.example.test");
    expect(readText).toHaveBeenCalledTimes(1);
    expect(connect).not.toHaveBeenCalled();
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

it("checks an accepted invitation's workspace after read failure without another registration or activation", async () => {
  mockHost();
  vi.spyOn(api, "shellApps").mockResolvedValue([]);
  const other = { id: "acct_other", status: "online", portalUrl: "https://old.example.test",
    user: { id: "other", email: "other@example.test", name: "Other" },
    orgs: [{ id: "other_team", name: "Previous Team", role: "owner", workspaces: [{ id: "old", name: "Previous Workspace" }] }] };
  const joined = { id: "acct_joined", status: "online", portalUrl: "https://team.example.test",
    user: { id: "invitee", email: "sam@example.test", name: "Sam" },
    orgs: [{ id: "new_team", name: "New Team", role: "member", workspaces: [{ id: "new", name: "New Workspace" }] }] };
  const tree = { local: [{ id: "local:ws_1", name: "Personal" }], accounts: [other],
    active: { account: other.id, org: "other_team", workspace: "old" } };
  const contexts = vi.mocked(api.contexts);
  contexts.mockResolvedValue(tree as never);
  const setActive = vi.spyOn(api, "setActive").mockResolvedValue(undefined as never);
  const joinedAccount = vi.spyOn(api, "connectAccount").mockImplementation(async () => {
    contexts.mockRejectedValueOnce(new Error("Workspace directory unavailable"));
    return { id: joined.id };
  });
  await openJoin();
  await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
  const obsoleteJoin = button("Join and register")!;
  await key(input("password"), "Enter");
  await settle();
  expect(text()).toContain("Workspace directory unavailable");
  expect(button("Join and register"), "Confirmed invite must not offer a second registration").toBeUndefined();
  expect(text()).toContain("Invitation accepted");
  expect(root.querySelector('[name="invite"]')).toBeNull();
  expect(root.querySelector('[name="password"]')).toBeNull();

  const read = button("Check workspace")!;
  const before = contexts.mock.calls.length;
  let finishRead!: (value: typeof tree) => void;
  contexts.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve as typeof finishRead; }));
  await act(async () => { obsoleteJoin.click(); read.click(); read.click(); });
  expect(contexts).toHaveBeenCalledTimes(before + 1);
  expect(joinedAccount).toHaveBeenCalledTimes(1);
  await act(async () => { finishRead(tree); });
  await vi.waitFor(() => expect(text()).toContain("Mini could not confirm workspaces for the account that just joined."));
  expect(text()).not.toContain("Previous Team");

  contexts.mockResolvedValueOnce({ ...tree, accounts: [other, joined] } as never);
  await click(button("Check workspace"));
  await vi.waitFor(() => expect(text()).toContain("New Workspace"));
  expect(text()).not.toContain("Previous Workspace");
  expect(setActive).not.toHaveBeenCalled();
  expect(joinedAccount).toHaveBeenCalledTimes(1);
  expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}")).toMatchObject({ step: "managed", connectedAccount: joined.id });
  expect(localStorage.getItem(PROGRESS_KEY)).not.toMatch(/hunter2|abcdefghijklmnop1234/);
});

it("finishes onboarding with the Portal just connected when a different team is still active", async () => {
  mockHost();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/api/v1/apps?")) return new Response("[]", { headers: { "Content-Type": "application/json" } });
    throw new TypeError("Failed to fetch");
  }));
  const other = { id: "acct_other", status: "online", portalUrl: "https://old.example.test",
    user: { id: "u_other", email: "old@example.test", name: "Other" },
    orgs: [{ id: "org_other", name: "Previous Team", role: "owner", workspaces: [{ id: "ws_other", name: "Previous Workspace" }] }] };
  const joined = { id: "acct_joined", status: "online", portalUrl: "https://team.example.test",
    user: { id: "u_joined", email: "sam@example.test", name: "Sam" },
    orgs: [{ id: "org_joined", name: "New Team", role: "member", workspaces: [] }] };
  let connected = false;
  const tree = () => ({
    local: [{ id: "local:ws_1", name: "Personal" }], accounts: connected ? [joined, other] : [other],
    active: { account: other.id, org: "org_other", workspace: "ws_other" },
  });
  vi.mocked(api.contexts).mockImplementation(async () => tree() as never);
  const set = vi.spyOn(api, "setActive").mockResolvedValue(undefined as never);
  vi.spyOn(api, "connectAccount").mockImplementation(async () => { connected = true; return { id: joined.id }; });
  await openJoin();
  await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
  await key(input("password"), "Enter");
  await settle();
  expect(root.querySelector("h1")?.textContent).toContain("New Team");
  expect(root.textContent).not.toContain("Previous Team");
  expect(root.textContent).not.toContain("Required apps");
  expect(set).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}")).toMatchObject({ step: "managed", connectedAccount: joined.id });
  expect(localStorage.getItem(PROGRESS_KEY)).not.toContain("hunter2");
  expect(localStorage.getItem(PROGRESS_KEY)).not.toContain("abcdefghijklmnop1234");
  await act(() => { render(null, root); });
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
  await settle();
  expect(root.querySelector("h1")?.textContent).toContain("New Team");
  expect(root.textContent).not.toContain("Previous Team");
  await act(() => { render(null, root); });
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "org", step: "managed" }));
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
  expect(root.textContent).toContain("No organisation connected");
  expect(button("Continue")?.disabled).toBe(true);
});

it.each(["distinct teams", "same display names"] as const)("opens only the exact selected workspace: %s", async scenario => {
  mockHost();
  const readScopes: string[] = [];
  let active = { account: "acct_old", org: "old", workspace: "acct_old/ws_old" };
  const original = { ...active };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = new URL(String(url), "http://fixture.local");
    if (path.pathname === "/api/v1/portal/acct_choice/orgs/south/templates/effective" &&
        path.searchParams.get("workspace") === "ws_south") {
      return new Response(JSON.stringify({orgId:"south",workspaceId:"ws_south",
        items:[{packageId:"dev.acme.ready",version:"1.0.0",required:true,sha256:null}]}),
        {headers:{"Content-Type":"application/json"}});
    }
    if (String(url).includes("/api/v1/apps?")) {
      readScopes.push(new URL(String(url), "http://fixture.local").searchParams.get("workspace") ?? "");
      return new Response("[]", { headers: { "Content-Type": "application/json" } });
    }
    throw new TypeError("Failed to fetch");
  }));
  const other = { id: "acct_old", status: "online", portalUrl: "https://old.example.test",
    user: { id: "u_old", email: "old@example.test", name: "Other" },
    orgs: [{ id: "old", name: "Previous Team", role: "owner", workspaces: [{ id: "acct_old/ws_old", name: "General" }] }] };
  const sameName = scenario === "same display names";
  const teamName = sameName ? "Delivery Team" : "South Team";
  const joined = { id: "acct_choice", status: "online", portalUrl: "https://team.example.test",
    user: { id: "u_new", email: "sam@example.test", name: "Sam" },
    orgs: [{ id: "north", name: sameName ? teamName : "North Team", slug: "north-team", role: "member",
      workspaces: [{ id: "acct_choice/ws_north", name: "General", slug: "general" }] },
      { id: "south", name: teamName, slug: "south-team", role: "member",
        workspaces: [{ id: "acct_choice/ws_south", name: "General", slug: "general" }] }] };
  let connected = false, fail = true;
  vi.mocked(api.contexts).mockImplementation(async () => ({
    local: [{ id: "local:ws_1", name: "Personal" }], accounts: connected ? [other, joined] : [other], active,
  }) as never);
  const set = vi.spyOn(api, "setActive").mockImplementation(async (c) => {
    if (fail) throw new HostError(403, { code: "forbidden", message: "Workspace unavailable" });
    active = c as typeof active;
    return c;
  });
  const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
  vi.spyOn(api, "connectAccount").mockImplementation(async () => { connected = true; return { id: joined.id }; });
  await openJoin();
  await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
  await key(input("password"), "Enter"); await settle();
  expect(root.querySelector("h1")?.textContent).toBe("Choose your team workspace");
  expect(active).toEqual(original);
  expect(set).not.toHaveBeenCalled();
  expect(rules).not.toHaveBeenCalled();
  expect(button("Open workspace")?.disabled).toBe(true);
  const choice = need(root.querySelector("select"), "team workspace select");
  const selectedLabel = sameName ? "Delivery Team · General · south-team/general" : "South Team · General";
  expect([...choice.options].map((o) => o.text)).toEqual(["Choose a workspace",
    sameName ? "Delivery Team · General · north-team/general" : "North Team · General", selectedLabel]);
  const south = need([...choice.options].find((o) => o.text === selectedLabel), "selected workspace option");
  const north = need(choice.options[1], "initial workspace option");
  await act(() => { choice.value = north.value; choice.dispatchEvent(new Event("change", { bubbles: true })); });
  const open = need(button("Open workspace"), "open workspace");
  await act(() => {
    choice.value = south.value;
    choice.dispatchEvent(new Event("change", { bubbles: true }));
    open.click(); // before the chooser repaints, North must not be activated
  });
  const target = { account: joined.id, org: "south", workspace: "acct_choice/ws_south" };
  await settle();
  expect(root.textContent).toContain("That workspace did not open.");
  expect(active).toEqual(original);
  expect(set.mock.calls).toEqual([[target]]);
  expect(rules).not.toHaveBeenCalled();
  expect(readScopes).not.toContain("acct_choice/ws_north");
  expect(readScopes).not.toContain("acct_choice/ws_south");
  fail = false;
  await click(button("Open workspace")); await settle();
  expect(set.mock.calls).toEqual([[target], [target]]);
  expect(active).toEqual(target);
  expect(root.querySelector("h1")?.textContent).toBe(`${teamName} manages a few things`);
  expect(readScopes).toContain("acct_choice/ws_south");
  expect(readScopes).not.toContain("acct_choice/ws_north");
  expect(rules).toHaveBeenCalledTimes(1);
  await act(() => { render(null, root); });
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
  await settle();
  expect(root.querySelector("h1")?.textContent).toBe(`${teamName} manages a few things`);
  expect(set.mock.calls).toEqual([[target], [target]]);
});

it("uses distinct short workspace references only for duplicate labels on older hosts", () => {
  const account = { id: "acct", portalUrl: "https://fixture.test", user: { id: "user", email: "test@fixture.test", name: "Fixture" },
    orgs: [{ id: "org", name: "Team", role: "member", workspaces: [
      { id: "acct/ws_old_a123456", name: "General", role: "member", projects: [] },
      { id: "acct/ws_old_b123456", name: "General", role: "member", projects: [] },
      { id: "acct/ws_other", name: "Design", role: "member", projects: [] },
    ] }] };
  expect(teamDestinations(account)).toEqual([
    { org: "org", workspace: "acct/ws_old_a123456", label: "Team · General · ref a123456" },
    { org: "org", workspace: "acct/ws_old_b123456", label: "Team · General · ref b123456" },
    { org: "org", workspace: "acct/ws_other", label: "Team · Design" },
  ]);
});

it("asks before opening the one remaining workspace when the saved team workspace is gone", async () => {
  mockHost();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/api/v1/apps?")) return new Response("[]", { headers: { "Content-Type": "application/json" } });
    throw new TypeError("Failed to fetch");
  }));
  const account = { id: "acct_joined", status: "online", portalUrl: "https://team.example.test",
    user: { id: "u_new", email: "sam@example.test", name: "Sam" },
    orgs: [{ id: "new", name: "New Team", role: "member", workspaces: [{ id: "acct_joined/ws_kept", name: "Delivery" }] }] };
  let active: { account?: string; org?: string; workspace: string } = { workspace: "local:ws_1" };
  vi.mocked(api.contexts).mockImplementation(async () => ({
    local: [{ id: "local:ws_1", name: "Personal" }], accounts: [account], active,
  }) as never);
  const set = vi.spyOn(api, "setActive").mockImplementation(async (c) => { active = c as typeof active; return c; });
  const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "org", step: "managed", connectedAccount: account.id,
    joinedDestination: { org: "new", workspace: "acct_joined/ws_gone" },
  }));
  await act(async () => { await refreshContexts(); });
  await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
  await settle();
  expect(root.querySelector("h1")?.textContent).toBe("Choose your team workspace");
  expect(root.textContent).not.toContain("Required apps");
  expect(set).not.toHaveBeenCalled();
  expect(rules).not.toHaveBeenCalled();
  expect(active).toEqual({ workspace: "local:ws_1" });

  const choice = need(root.querySelector("select"), "workspace select");
  expect([...choice.options].map((o) => o.text)).toEqual(["Choose a workspace", "New Team · Delivery"]);
  const delivery = need(choice.options[1], "new workspace");
  await act(() => { choice.value = delivery.value; choice.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(button("Open workspace"));
  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith({ account: account.id, org: "new", workspace: "acct_joined/ws_kept" });
  expect(root.querySelector("h1")?.textContent).toBe("New Team manages a few things");
  expect(rules).toHaveBeenCalledTimes(1);
});

it.each([["offline", "Your Portal is offline"], ["pending_approval", "Waiting for device approval"]] as const)(
  "keeps onboarding bound to the saved %s account until it is available",
  async (initialStatus, heading) => {
    mockHost();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/api/v1/apps?")) return new Response("[]", { headers: { "Content-Type": "application/json" } });
      throw new TypeError("Failed to fetch");
    }));
    const prior = { account: "acct_old", org: "old", workspace: "acct_old/ws_keep" };
    let active = prior;
    const other = { id: "acct_old", status: "online", portalUrl: "https://old.example.test",
      user: { id: "other", email: "other@example.test", name: "Other" },
      orgs: [{ id: "old", name: "Delivery", role: "member", workspaces: [{ id: "acct_old/ws_keep", name: "Other team's room" }] }] };
    const joined = { id: "acct_joined", status: initialStatus as string, portalUrl: "https://team.example.test",
      user: { id: "joined", email: "new@example.test", name: "Member" },
      orgs: [{ id: "new", name: "Delivery", role: "member", workspaces: [{ id: "acct_joined/ws_room", name: "Expected room" }] }] };
    vi.mocked(api.contexts).mockImplementation(async () => ({
      local: [{ id: "local:ws_1", name: "Personal" }], accounts: [other, { ...joined }], active,
    }) as never);
    const attempt = vi.spyOn(api, "refreshAccount").mockImplementation(async (id) => {
      expect(id).toBe(joined.id);
      joined.status = "online";
      return joined as never;
    });
    const set = vi.spyOn(api, "setActive").mockImplementation(async c => { active = c as typeof active; return c; });
    const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "org", step: "managed", connectedAccount: joined.id }));
    await act(async () => { await refreshContexts(); });
    await act(() => { render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); });
    await settle();
    expect(root.querySelector("h1")?.textContent).toBe(heading);
    expect(root.textContent).toContain("team.example.test");
    expect(root.textContent).not.toContain("Other team's room");
    expect(root.querySelector("select")).toBeNull();
    expect(button("Continue")).toBeUndefined();
    expect(active).toEqual(prior);
    expect(rules).not.toHaveBeenCalled();
    await click(button("Check Portal again"));
    await settle();
    expect(attempt).toHaveBeenCalledExactlyOnceWith(joined.id);
    expect(active).toEqual(prior);
    expect(set).not.toHaveBeenCalled();
    const picker = need(root.querySelector("select"), "team workspace selector after reconnect");
    expect([...picker.options].map(o => o.text)).toEqual(["Choose a workspace", "Delivery · Expected room"]);
    await act(() => { picker.value = picker.options[1].value; picker.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(button("Open workspace"));
    await settle();
    expect(set).toHaveBeenCalledExactlyOnceWith({ account: joined.id, org: "new", workspace: "acct_joined/ws_room" });
    expect(rules).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["offline", "offline", "Your Portal is offline"],
  ["pending_approval", "pending_approval", "Waiting for device approval"],
  ["online", "pending_approval", "Waiting for device approval"],
] as const)("keeps the current workspace when a new join changes from %s to %s", async (initialStatus, status, heading) => {
  mockHost();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/api/v1/apps?")) return new Response("[]", { headers: { "Content-Type": "application/json" } });
    throw new TypeError("Failed to fetch");
  }));
  const prior = { account: "acct_old", org: "old", workspace: "acct_old/ws_current" };
  let active = prior;
  const other = { id: prior.account, status: "online", portalUrl: "https://old.example.test",
    user: { id: "other", email: "other@example.test", name: "Other" },
    orgs: [{ id: prior.org, name: "Delivery", role: "owner", workspaces: [{ id: prior.workspace, name: "Current room" }] }] };
  const joined = { id: "acct_joined", portalUrl: "https://team.example.test",
    user: { id: "joined", email: "sam@example.test", name: "Sam" },
    orgs: [{ id: "new", name: "Delivery", role: "member", workspaces: [{ id: "acct_joined/ws_cached", name: "New room" }] }] };
  let connected = false, readsAfterJoin = 0, available = false;
  vi.mocked(api.contexts).mockImplementation(async () => ({
    local: [{ id: "local:ws_1", name: "Personal" }], active, accounts: connected
      ? [other, { ...joined, status: available ? "online" : readsAfterJoin++ === 0 ? initialStatus : status }] : [other],
  }) as never);
  const connect = vi.spyOn(api, "connectAccount").mockImplementation(async () => { connected = true; return { id: joined.id }; });
  const set = vi.spyOn(api, "setActive").mockImplementation(async c => { active = c as typeof prior; return c; });
  const rules = vi.spyOn(api, "rules").mockResolvedValue([]);
  const recheck = vi.spyOn(api, "refreshAccount").mockImplementation(async () => { available = true; return joined as never; });

  await openJoin();
  await fill("invite", INVITE); await fill("name", "Sam"); await fill("email", "sam@example.test"); await fill("password", "hunter2-hunter2");
  await key(input("password"), "Enter");
  await settle();
  expect(root.querySelector("h1")?.textContent).toBe(heading);
  expect(root.textContent).toContain("team.example.test");
  expect(set).not.toHaveBeenCalled();
  expect(rules).not.toHaveBeenCalled();
  expect(active).toEqual(prior);
  expect(JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}")).toMatchObject({ step: "managed", connectedAccount: joined.id });
  expect(localStorage.getItem(PROGRESS_KEY)).not.toContain("hunter2");

  await click(button("Check Portal again"));
  await settle();
  expect(recheck).toHaveBeenCalledExactlyOnceWith(joined.id);
  expect(connect).toHaveBeenCalledTimes(1);
  expect(set).not.toHaveBeenCalled();
  const picker = need(root.querySelector("select"), "explicit workspace selection");
  await act(() => { picker.value = picker.options[1].value; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(button("Open workspace"));
  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith({ account: joined.id, org: "new", workspace: "acct_joined/ws_cached" });
  expect(rules).toHaveBeenCalledTimes(1);
});

it("keeps the exact workspace label and drops a stale rules response after leaving it", async () => {
  mockHost();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/api/v1/apps?")) return new Response("[]", { headers: { "Content-Type": "application/json" } });
    throw new TypeError("Failed to fetch");
  }));
  const account = { id: "acct_rules", status: "online", portalUrl: "https://team.example.test",
    user: { id: "u_rules", email: "person@example.test", name: "Person" },
    orgs: [{ id: "org_rules", name: "Team", slug: "team", role: "member", workspaces: [
      { id: "acct_rules/ws_design", name: "General", slug: "design" },
      { id: "acct_rules/ws_delivery", name: "General", slug: "delivery" },
      { id: "acct_rules/ws_support", name: "General", slug: "support" },
    ] }] };
  const design = { account: account.id, org: "org_rules", workspace: "acct_rules/ws_design" };
  const delivery = { ...design, workspace: "acct_rules/ws_delivery" };
  const support = { ...design, workspace: "acct_rules/ws_support" };
  let active = design;
  vi.mocked(api.contexts).mockImplementation(async () => ({ local: [], accounts: [account], active }) as never);
  const set = vi.spyOn(api, "setActive").mockImplementation(async (target) => { active = target as typeof design; return target; });
  let release!: (rules: Awaited<ReturnType<typeof api.rules>>) => void;
  const readRules = vi.spyOn(api, "rules")
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockRejectedValueOnce(new Error("Fixture disconnected"))
    .mockResolvedValue([]);
  await act(async () => { await refreshContexts(); });
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, start: "org", step: "managed", connectedAccount: account.id,
    joinedDestination: { org: design.org, workspace: design.workspace } }));
  await act(() => render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root));
  await vi.waitFor(() => expect(root.textContent).toContain("Workspace in use: Team · General · team/design"));
  expect(root.textContent).toContain("Checking organisation rules…");
  expect(root.textContent).not.toContain("No organisation rules yet");
  expect(readRules).toHaveBeenCalledTimes(1);
  expect(set).not.toHaveBeenCalled();
  // Switch elsewhere externally so selecting Delivery still needs an actual activation.
  active = support;
  await act(async () => { await refreshContexts(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Choose your team workspace"));
  await act(async () => { release([{ id: "design-rule", source: "org" }] as Awaited<ReturnType<typeof api.rules>>); });
  expect(root.textContent).not.toContain("1 rule");
  expect(root.textContent).not.toContain("Workspace in use:");
  expect(set).not.toHaveBeenCalled();
  const choice = need(root.querySelector("select"), "workspace chooser");
  const chosen = need([...choice.options].find(o => o.text === "Team · General · team/delivery"), "delivery option");
  await act(() => { choice.value = chosen.value; choice.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(button("Open workspace"));
  await vi.waitFor(() => expect(root.textContent).toContain("Could not check organisation rules."));
  expect(root.textContent).toContain("Workspace in use: Team · General · team/delivery");
  expect(root.textContent).not.toContain("1 rule");
  expect(root.textContent).not.toContain("No organisation rules yet");
  expect(set.mock.calls).toEqual([[delivery]]);
  await click(button("Check again"));
  await vi.waitFor(() => expect(root.textContent).toContain("No organisation rules yet"));
  expect(active).toEqual(delivery);
});

it("checks required apps read-only in the exact opened team workspace", async () => {
  mockHost();
  const account = "acct_fixture", org = "org_fixture";
  const a = "ws_a", b = "ws_b";
  let id = a, member = "usr_fixture";
  vi.mocked(api.contexts).mockImplementation(async () => ({
    local: [{ id:"local:ws_1", name:"Personal" }], active:{account,org,workspace:`${account}/${id}`},
    accounts:[{ id:account,status:"online",portalUrl:"https://fixture.invalid",
      user:{id:member,email:"fixture@example.invalid",name:"Fixture"},
      orgs:[{id:org,name:"Team",role:"member",workspaces:[{id:`${account}/${id}`,name:"General",role:"member"}]}] }],
  }) as never);
  vi.spyOn(api,"rules").mockResolvedValue([]);
  const activation = vi.spyOn(api,"setActive");
  const templates: {url:URL; respond:(response:Response)=>void}[] = [];
  const hash = "a".repeat(64);
  const json = (value:unknown, status=200) => new Response(JSON.stringify(value), {status,headers:{"Content-Type":"application/json"}});
  const trace: {method:string;url:URL}[]=[];
  let holdInventory = false;
  const heldInventory: ((response: Response) => void)[] = [];
  const inventoryTrace = () => trace.filter(x => x.url.pathname === "/api/v1/apps" && x.url.searchParams.get("account") === account);
  const winner = {id:"dev.acme.ready",version:"1.2.3",enabled:true,source:"portal:acct_fixture",sha256:hash,manifest:{name:"Ready app",views:[]}};
  const winners = [winner, {...winner,id:"dev.acme.disabled",enabled:false},
    {...winner,id:"dev.acme.wrong-version",version:"1.2.2"}, {...winner,id:"dev.acme.unverified",sha256:"b".repeat(64)}];
  vi.stubGlobal("fetch",vi.fn(async (input:string, init:RequestInit) => {
    const url = new URL(input,"http://fixture.local");
    trace.push({method:init.method ?? "GET",url});
    if (url.pathname.endsWith("/templates/effective"))
      return new Promise<Response>(respond => templates.push({url,respond}));
    if (url.pathname === "/api/v1/apps") {
      if (holdInventory && url.searchParams.get("account") === account)
        return new Promise<Response>(resolve => heldInventory.push(resolve));
      return json(winners);
    }
    throw new TypeError("No external calls in fixture");
  }));
  localStorage.setItem(PROGRESS_KEY,JSON.stringify({v:1,start:"org",step:"managed",connectedAccount:account}));
  const openApp = vi.fn();
  await act(async () => { await refreshContexts(); render(h(OnboardingPage,{toast:vi.fn(),navigate:vi.fn(),openApp}),root); });
  const section = () => root.querySelector('[aria-label="Required apps"]');
  const ready = (n:number) => vi.waitFor(() => expect(templates).toHaveLength(n));
  await ready(1);
  expect(section()?.textContent).toContain("Checking required apps");
  const change = async (next:string) => {
    id=next;
    await act(async () => { await refreshContexts(); });
  };
  await change(b); await ready(2);
  await change(a); await ready(3);
  const needed = (packageId:string) => ({packageId,version:"1.2.3",required:true,sha256:hash});
  const respond = (n:number, value:unknown, status=200) => act(async () => { templates[n]!.respond(json(value,status)); });
  await respond(2,{orgId:org,workspaceId:a,items:["ready","missing","disabled","wrong-version","unverified"].map(name=>needed(`dev.acme.${name}`))});
  await vi.waitFor(() => expect(section()?.textContent).toContain("dev.acme.missing · Not installed"));
  const row = (name:string) => need([...section()!.querySelectorAll("li")].find(li=>li.querySelector("strong")?.textContent===`dev.acme.${name}`),name);
  expect(row("ready").textContent).toContain("Installed version matches");
  expect(row("ready").textContent).not.toContain("Ask an admin");
  expect(row("disabled").textContent).toContain("Unavailable in this Mini");
  expect(row("wrong-version").textContent).toContain("Installed version does not match");
  expect(row("unverified").textContent).toContain("Could not verify requirement");
  expect(row("missing").textContent, "a missing app needs its own next step").toContain("Ask an admin for the required release.");
  expect(row("disabled").textContent).toContain("Ask an admin how to make it available in this Mini.");
  expect(row("wrong-version").textContent).toContain("Ask an admin for the required version.");
  expect(row("unverified").textContent).toContain("Ask an admin to confirm the required release.");
  expect(section()?.querySelector("a")).toBeNull();
  await respond(0,{orgId:org,workspaceId:a,items:[needed("dev.acme.stale")]});
  await respond(1,{orgId:org,workspaceId:b,items:[]});
  expect(section()?.textContent).not.toMatch(/stale|No apps required/);

  // The administrator-side fixture changes only A's pin; the member stays on the same rendered step.
  const visibleSection = section();
  const recheck = need(button("Recheck required apps"),"confirmed readiness recheck");
  const beforeRecheck = trace.length;
  await act(() => { recheck.click(); recheck.click(); }); await ready(4);
  expect(trace.slice(beforeRecheck).map(x=>x.url.pathname).sort()).toContain(
    `/api/v1/portal/${account}/orgs/${org}/templates/effective`,
  );
  await respond(3,{orgId:org,workspaceId:a,items:[{...needed("dev.acme.wrong-version"),version:"1.2.2"}]});
  await vi.waitFor(() => expect(row("wrong-version").textContent).toContain("Installed version matches"));
  expect(section()).toBe(visibleSection);
  await click(button("Recheck required apps")); await ready(5);
  await respond(4,{orgId:org,workspaceId:a,items:null});
  await vi.waitFor(() => expect(section()?.textContent).toContain("Could not verify required apps"));
  expect(section()?.textContent).not.toContain("No apps required");
  const retry = need(button("Retry required apps"),"readiness retry");
  const beforeRetry = trace.length;
  await act(() => { retry.click(); retry.click(); }); await ready(6);
  expect(trace.slice(beforeRetry).map(x=>x.url.pathname).sort()).toContain(
    `/api/v1/portal/${account}/orgs/${org}/templates/effective`,
  );
  await respond(5,{error:{code:"forbidden",message:"Unavailable"}},403);
  await vi.waitFor(() => expect(section()?.textContent).toContain("Could not verify required apps"));
  holdInventory = true;
  const beforeEmptyInventory = inventoryTrace().length;
  try {
    await click(button("Retry required apps")); await ready(7);
    await respond(6,{orgId:org,workspaceId:a,items:[{...needed("dev.acme.suggested"),required:false}]});
    await vi.waitFor(() => expect(section()?.textContent, "A confirmed empty template must not wait for installed inventory").toContain("No apps required by this workspace"));
    expect(inventoryTrace()).toHaveLength(beforeEmptyInventory);
    // A subsequent current template with a required app reads the exact installed winner once.
    const again = need(button("Recheck required apps"), "empty readiness recheck");
    await act(() => { again.click(); again.click(); }); await ready(8);
    expect(inventoryTrace()).toHaveLength(beforeEmptyInventory);
    await respond(7,{orgId:org,workspaceId:a,items:[needed("dev.acme.ready")]});
    await vi.waitFor(() => expect(heldInventory).toHaveLength(1));
    expect(section()?.textContent).toContain("Checking required apps");
    expect(section()?.textContent).not.toContain("Installed version matches");
    await act(async () => { heldInventory.shift()!(json(winners)); });
    await vi.waitFor(() => expect(row("ready").textContent).toContain("Installed version matches"));
  } finally {
    holdInventory = false;
    heldInventory.splice(0).forEach(resolve => resolve(json(winners)));
  }
  // Same authenticated account and workspace IDs, but a different member now owns the Shell view.
  await click(button("Recheck required apps")); await ready(9);
  expect(section()).toBe(visibleSection);
  member = "usr_replacement";
  await act(async () => { await refreshContexts(); });
  await ready(10);
  await respond(9,{orgId:org,workspaceId:a,items:[needed("dev.acme.replacement")]});
  await vi.waitFor(() => expect(section()?.textContent).toContain("dev.acme.replacement · Not installed"));
  const beforeRetiredInventory = inventoryTrace().length;
  await respond(8,{orgId:org,workspaceId:a,items:[needed("dev.acme.prior-member")]});
  expect(inventoryTrace()).toHaveLength(beforeRetiredInventory);
  expect(section()?.textContent).not.toContain("dev.acme.prior-member");
  expect(section()?.textContent).toContain("dev.acme.replacement · Not installed");
  expect(templates.map(x=>x.url.searchParams.get("workspace"))).toEqual([a,b,a,a,a,a,a,a,a,a]);
  expect(templates.every(x=>x.url.pathname===`/api/v1/portal/${account}/orgs/${org}/templates/effective`)).toBe(true);
  const inventory=trace.filter(x=>x.url.pathname==="/api/v1/apps" && x.url.searchParams.get("account")===account);
  expect(inventory.some(x=>x.url.searchParams.get("workspace")===`${account}/${b}`)).toBe(true);
  expect(inventory.every(x=>x.url.searchParams.get("org")===org && !x.url.searchParams.has("project"))).toBe(true);
  expect(trace.every(x=>x.method==="GET")).toBe(true);
  expect(activation).not.toHaveBeenCalled();
  expect(openApp).not.toHaveBeenCalled();
});
