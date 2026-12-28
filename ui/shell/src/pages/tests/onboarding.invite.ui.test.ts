// @vitest-environment happy-dom
// First run for somebody a teammate invited: the invite is read on their press, they join, and they are in the team's workspace.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../../api/client";
import { arrivedInvite } from "../../state/joinLink";
import { firstRunShown, layout, onboarded, refreshContexts } from "../../state/store";
import { OnboardingPage } from "../onboarding";
import { PROGRESS_KEY } from "../onboarding/logic";

const LINK = "https://team.example.test/invite/abcdefghijklmnop1234";
const PREVIEW = { org: { id: "org_1", name: "Fernhill" }, inviter: { name: "Priya Raman" }, email: "sam@example.test", role: "member", message: "Come and help.", workspaces: [{ id: "ws_1", name: "Garden plans" }], projects: [], status: "pending" };
const LOCAL = { local: [{ id: "local:ws_1", name: "Personal" }], accounts: [], active: { workspace: "local:ws_1" } };
const account = (status: string, workspaces = [{ id: "acct_1/ws_1", name: "Garden plans", projects: [] }]) => ({ id: "acct_1", portalUrl: "https://team.example.test", status, user: { id: "usr_1", name: "Sam", email: "sam@example.test" }, orgs: status === "online" ? [{ id: "org_1", name: "Fernhill", role: "member", workspaces }] : [] });

let root: HTMLDivElement, tree: unknown, answer: () => Promise<Response>, asked: string[];
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  localStorage.removeItem(PROGRESS_KEY);
  onboarded.value = false; arrivedInvite.value = null; tree = LOCAL; asked = [];
  answer = async () => Response.json(PREVIEW);
  vi.stubGlobal("fetch", vi.fn((u: unknown) => { if (!String(u).includes("/preview")) return Promise.reject(new TypeError("Failed to fetch")); asked.push(String(u)); return answer(); }));
  vi.stubGlobal("WebSocket", class { onmessage?: unknown; onopen?: unknown; onclose?: unknown; onerror?: unknown; close() {} });
  vi.spyOn(api, "contexts").mockImplementation(async () => tree as never);
  vi.spyOn(api, "setActive").mockImplementation(async (c) => { tree = { ...(tree as object), active: c }; return c as never; });
  vi.spyOn(api, "refreshAccount").mockImplementation(async () => (tree as { accounts: never[] }).accounts[0]!);
  for (const [k, v] of Object.entries({ apps: [], providers: [], catalog: [], rules: [], shellApps: [], updateLocalWorkspace: undefined, seedWorkspace: undefined, autoConnectProvider: undefined, discoverProviders: { runtimes: [] }, detected: { agents: [], envProviders: [] }, dpStatus: { state: "ready", recoveryPending: false }, coreSettings: {}, portal: {} })) vi.spyOn(api, k as "apps").mockResolvedValue(v as never);
});
afterEach(async () => { await act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); onboarded.value = false; });

const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); };
const press = async (label: string) => { const b = button(label); expect(b, `${label} in ${text()}`).toBeTruthy(); await act(() => { b!.click(); }); await settle(); };
const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const fill = async (name: string, value: string) => { await act(() => { const i = input(name); i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const start = async () => { await act(async () => { await refreshContexts(); render(h(OnboardingPage, { toast: vi.fn(), navigate: vi.fn(), openApp: vi.fn() }), root); }); await settle(); };
const pick = async () => { await act(() => { document.querySelector<HTMLElement>('[data-path="org"] [role="radio"]')!.click(); }); await press("I have an invite"); };
const joins = (t = account("online")) => vi.spyOn(api, "connectAccount").mockImplementation(async () => { tree = { ...LOCAL, accounts: [t] }; return { id: "acct_1" } as never; });

it("reads the invite on the press, joins with a name and a password, and opens the team's workspace", async () => {
  const connect = joins();
  await start();
  expect(document.querySelector("[data-onb-primary]")?.textContent).toContain("Quick start");
  await pick();
  expect(document.activeElement).toBe(input("invite"));
  await fill("invite", LINK);
  expect(asked).toEqual([]);
  await press("Continue");
  expect(asked).toEqual(["https://team.example.test/portal/v1/invites/abcdefghijklmnop1234/preview"]);
  expect(text()).toContain("Priya Raman invited you to Fernhill");
  expect(text()).toContain("You will work in Garden plans, as a member.");
  expect(text()).toContain("Your own workspace stays on this computer. Nobody at Fernhill can see it.");
  expect(document.querySelector('input[name="email"], input[name="portal"]')).toBeNull();
  expect(document.activeElement).toBe(input("name"));
  await fill("name", "Sam"); await fill("password", "a-long-password");
  await press("Join Fernhill"); await settle();
  expect(connect.mock.calls[0]![0]).toEqual({ portalUrl: "https://team.example.test", email: "sam@example.test", password: "a-long-password", name: "Sam", inviteToken: "abcdefghijklmnop1234" });
  expect(text()).toContain("You’re in Garden plans");
  expect(text()).not.toMatch(/How should Mini browse|Pick your starter apps|Give the agent a model/);
  await press("Open Garden plans");
  expect(onboarded.value).toBe(true);
  expect(layout.value.items).toEqual([]);
  expect(firstRunShown.value).toBe(false);
});

it("still adds the starter apps when they open the team's page before the list of apps is in", async () => {
  let came: (all: never[]) => void = () => {};
  const notes = { packageId: "dev.mini.notes", version: "1.0.0", source: "local", name: "Notes", publisher: "Mini", installed: false };
  vi.spyOn(api, "catalog").mockImplementation(() => new Promise((ok) => { came = ok as never; }));
  const install = vi.spyOn(api, "install").mockResolvedValue({ status: "installed" } as never);
  joins();
  await start(); await pick(); await fill("invite", LINK); await press("Continue");
  await fill("name", "Sam"); await fill("password", "a-long-password"); await press("Join Fernhill");
  await press("Open Garden plans");
  await act(() => { render(null, root); });
  expect(install).not.toHaveBeenCalled();
  came([notes] as never[]); await settle();
  expect(install.mock.calls.map((c) => c[0])).toEqual([expect.objectContaining({ packageId: "dev.mini.notes" })]);
});

it("goes straight to the invite that opened Mini, and still asks nobody anything until Continue", async () => {
  arrivedInvite.value = LINK;
  await start();
  expect(text()).toContain("You opened an invite from team.example.test");
  expect(input("invite").value).toBe(LINK);
  expect(document.activeElement).toBe(button("Continue"));
  expect(asked).toEqual([]);
  expect(arrivedInvite.value).toBeNull();
  expect(localStorage.getItem(PROGRESS_KEY)).not.toContain("abcdefghijklmnop1234");
  await press("Continue");
  expect(text()).toContain("Priya Raman invited you to Fernhill");
});

it.each([
  ["expired", async () => Response.json({ ...PREVIEW, status: "expired" }), "This invite has expired", "Use another link"],
  ["taken back", async () => Response.json({ ...PREVIEW, status: "revoked" }), "This invite was taken back", "Use another link"],
  ["unknown", async () => new Response("{}", { status: 404 }), "This link does not work", "Use another link"],
  ["out of reach", async () => { throw new TypeError("Failed to fetch"); }, "Mini could not reach team.example.test", "Try again"],
] as const)("says so when the invite is %s, with one next step", async (_name, given, title, next) => {
  answer = given;
  await start(); await pick(); await fill("invite", LINK); await press("Continue");
  expect(document.querySelector("h1")?.textContent).toBe(title);
  expect(document.querySelectorAll(".btn.primary")).toHaveLength(1);
  answer = async () => Response.json(PREVIEW);
  await press(next);
  if (next === "Try again") expect(text()).toContain("Priya Raman invited you"); else expect(input("invite").value).toBe("");
});

it("lets whoever used the invite already sign in, with the address filled in", async () => {
  const connect = joins();
  answer = async () => Response.json({ ...PREVIEW, status: "accepted" });
  await start(); await pick(); await fill("invite", LINK); await press("Continue");
  expect(text()).toContain("This invite was already used");
  expect(input("email").value).toBe("sam@example.test");
  expect(document.activeElement).toBe(input("password"));
  await fill("password", "mine"); await press("Sign in");
  expect(connect.mock.calls[0]![0]).toEqual({ portalUrl: "https://team.example.test", email: "sam@example.test", password: "mine" });
  expect(text()).toContain("You’re in Garden plans");
});

it("says the address has an account when the password is not its own", async () => {
  vi.spyOn(api, "connectAccount").mockRejectedValue(new HostError(401, { code: "unauthenticated", message: "Email or password is incorrect.", detail: { portalStatus: 401 } } as never));
  await start(); await pick(); await fill("invite", LINK); await press("Continue");
  await fill("name", "Sam"); await fill("password", "a-new-password"); await press("Join Fernhill");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("sam@example.test already has an account at Fernhill");
  expect(document.activeElement).toBe(input("password"));
});

it("waits for an approval with their own workspace one press away, and goes on when it comes", async () => {
  joins(account("pending_approval"));
  await start(); await pick(); await fill("invite", LINK); await press("Continue");
  await fill("name", "Sam"); await fill("password", "a-long-password"); await press("Join Fernhill");
  expect(text()).toContain("Your team has to let this computer in");
  expect(button("Use Mini on your own meanwhile")).toBeTruthy();
  tree = { ...LOCAL, accounts: [account("online")] };
  await press("Check again");
  await settle();
  expect(text()).toContain("You’re in Garden plans");
});
