// @vitest-environment happy-dom
// The door, rendered in Settings › Accounts › Join an organisation: with the lab off the invite form joins as before; with it
// on, the form's button and Enter open the door (one read-only preview GET, no join), Not now joins nothing, Accept runs
// the same join exactly once, a failed join goes back to the form, and a good one ends in the lobby.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../../api/client";
import { labDoor } from "../../state/labSignals";
import { ConnectDialog } from "./Accounts";
import { connectBody, type ConnectForm } from "./accountsLogic";

const INVITE = "https://portal.fieldwork.test/invite/abcdefghijklmnop1234";
const PREVIEW = {
  org: { id: "org_1", name: "Fieldwork Studio", slug: "fieldwork" },
  inviter: { name: "Priya Nair", email: "priya@fieldwork.test" },
  email: "ana@fieldwork.test", role: "member", message: null,
  workspaces: [{ id: "ws_1", name: "Product" }], projects: [], expiresAt: 1_800_000_000_000, status: "pending",
};
const TREE = {
  local: [{ id: "local:ws_1", name: "Personal" }],
  accounts: [{ id: "acct_1", portalUrl: "https://portal.fieldwork.test", user: { id: "u1", email: "ana@fieldwork.test", name: "Ana" }, orgs: [{ id: "org_1", name: "Fieldwork Studio", role: "member", workspaces: [{ id: "ws_1", name: "Product", role: "member", projects: [] }] }] }],
  active: { workspace: "local:ws_1" },
};

let root: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  fetchMock = vi.fn(async (url: string) => {
    if (String(url).includes("/portal/v1/invites/")) return new Response(JSON.stringify(PREVIEW), { status: 200 });
    throw new TypeError("Failed to fetch");
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("WebSocket", class { close() {} });
  vi.spyOn(api, "contexts").mockResolvedValue(TREE as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "shellApps").mockResolvedValue([{ id: "dev.mini.teamboard", version: "1", manifest: { name: "Team Board" }, scope: { kind: "org", id: "org_1" }, enabled: true, required: true }] as never);
  vi.spyOn(api, "policyIn").mockResolvedValue({ org: "org_1", account: "acct_1", role: "member", fetchedAt: 1, stale: false, policy: { browser: { httpsOnly: true } }, enforcement: {}, warnings: [] });
});
afterEach(() => {
  render(null, root); root.remove(); document.body.innerHTML = "";
  labDoor.value = false;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const text = () => document.body.textContent ?? "";
const button = (label: string | RegExp) => [...document.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? "")));
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(() => { (el as HTMLElement).click(); }); };
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const fill = async (name: string, value: string) => {
  await act(() => { const i = document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!; i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); });
};
const previewCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes("/portal/v1/invites/"));

async function openInviteForm(onDone = vi.fn(), onClose = vi.fn()) {
  await act(() => { render(h(ConnectDialog, { onClose, onDone, initial: { mode: "invite" } }), root); });
  await fill("invite", INVITE);
  await fill("name", "Ana Ruiz");
  await fill("email", "ana@fieldwork.test");
  await fill("password", "correct horse");
  return { onDone, onClose };
}
const FORM: ConnectForm = { mode: "invite", invite: INVITE, portal: "https://portal.fieldwork.test", name: "Ana Ruiz", email: "ana@fieldwork.test", password: "correct horse" };

describe("the door: lab off", () => {
  it("leaves the invite flow exactly as it was: Join and register joins at once, and no preview is read", async () => {
    const join = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "acct_1" });
    const { onDone } = await openInviteForm();
    expect(button("Continue")).toBeUndefined();
    await click(button("Join and register"));
    await settle();
    expect(join).toHaveBeenCalledTimes(1);
    expect(join.mock.calls[0]![0]).toEqual(connectBody(FORM));
    expect(previewCalls()).toHaveLength(0);
    expect(onDone).toHaveBeenCalledWith("You joined the organisation", { id: "acct_1" });
    expect(document.querySelector("[data-door]")).toBeNull();
  });
});

describe("the door: lab on", () => {
  beforeEach(() => { labDoor.value = true; });

  it("opens the door instead of joining: one read-only preview, three equal lists, nothing joined", async () => {
    const join = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "acct_1" });
    await openInviteForm();
    await click(button("Continue"));
    await settle();
    expect(join).not.toHaveBeenCalled();
    expect(previewCalls()).toHaveLength(1);
    expect(String(previewCalls()[0]![0])).toBe("https://portal.fieldwork.test/portal/v1/invites/abcdefghijklmnop1234/preview");
    expect(document.querySelector("[data-door]")).toBeTruthy();
    expect(text()).toContain("Fieldwork Studio");
    expect(text()).toContain("Invited by Priya Nair");
    expect(text()).toMatch(/you will join as Member/);
    const lists = [...document.querySelectorAll(".door-list")].map((s) => s.getAttribute("data-list"));
    expect(lists).toEqual(["manage", "see", "never"]);
    // Equal prominence: the same element, class and heading level for all three.
    const heads = [...document.querySelectorAll(".door-list h4")].map((x) => x.textContent);
    expect(heads.map((t) => t?.replace(/\d+$/, ""))).toEqual(["They can manage", "They can see", "They can't see"]);
    expect(document.querySelectorAll(".door-unknown")).toHaveLength(3);
    expect(button("Not now")).toBeTruthy();
    expect(button("Accept and step inside")).toBeTruthy();
  });

  it("Not now goes back to the form with what was typed, and joins nothing", async () => {
    const join = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "acct_1" });
    const { onDone } = await openInviteForm();
    await click(button("Continue"));
    await settle();
    await click(button("Not now"));
    await settle();
    expect(join).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(document.querySelector("[data-door]")).toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[name="name"]')!.value).toBe("Ana Ruiz");
  });

  it("Enter in a field opens the door too; it never joins by itself", async () => {
    const join = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "acct_1" });
    await openInviteForm();
    await act(() => { document.querySelector('input[name="email"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(join).not.toHaveBeenCalled();
    expect(document.querySelector("[data-door]")).toBeTruthy();
  });

  it("a form with mistakes shows them as before and reads nothing", async () => {
    const join = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "acct_1" });
    await act(() => { render(h(ConnectDialog, { onClose: vi.fn(), onDone: vi.fn(), initial: { mode: "invite" } }), root); });
    await click(button("Continue"));
    await settle();
    expect(previewCalls()).toHaveLength(0);
    expect(join).not.toHaveBeenCalled();
    expect(text()).toContain("Paste the invite link or token you were sent.");
  });

  it("Accept runs the existing join once, with the same body, then the lobby shows what is being set up", async () => {
    const join = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "acct_1" });
    const { onDone } = await openInviteForm();
    await click(button("Continue"));
    await settle();
    await click(button("Accept and step inside"));
    await settle();
    expect(join).toHaveBeenCalledTimes(1);
    expect(join.mock.calls[0]![0]).toEqual(connectBody(FORM));
    expect(document.querySelector("[data-lobby]")).toBeTruthy();
    expect(text()).toContain("Welcome to Fieldwork Studio");
    expect(text()).toContain("Joined as Member");
    expect(text()).toContain("Product");
    expect(text()).toContain("In your workspace menu now");
    expect(text()).toContain("Team Board");
    expect(document.querySelector('[data-sentence="browser.httpsOnly"]')).toBeTruthy();
    expect(api.policyIn).toHaveBeenCalledWith({ account: "acct_1", org: "org_1", workspace: "ws_1" });
    expect(onDone).not.toHaveBeenCalled();
    await click(button("Done"));
    expect(onDone).toHaveBeenCalledWith("You joined the organisation", { id: "acct_1" });
    expect(join).toHaveBeenCalledTimes(1);
  });

  it("a join that fails goes back to the form and shows the existing error", async () => {
    vi.spyOn(api, "connectAccount").mockRejectedValue(new HostError(401, { code: "unauthenticated", message: "Email or password is incorrect.", detail: { portalStatus: 401 } } as never));
    const { onDone } = await openInviteForm();
    await click(button("Continue"));
    await settle();
    await click(button("Accept and step inside"));
    await settle();
    expect(document.querySelector("[data-door]")).toBeNull();
    expect(document.querySelector('input[name="password"]')).toBeTruthy();
    expect(text()).toMatch(/password/i);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("Escape while the join is waiting stops it, joins nothing, and leaves Not now and Accept usable", async () => {
    const join = vi.spyOn(api, "connectAccount").mockImplementation(() => new Promise(() => {}));
    const { onDone } = await openInviteForm();
    await click(button("Continue"));
    await settle();
    await click(button("Accept and step inside"));
    await settle();
    expect(join).toHaveBeenCalledTimes(1);
    expect(button("Not now")?.disabled).toBe(true);
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(document.querySelector("[data-door]")).toBeTruthy();
    expect(button("Accept and step inside")?.disabled).toBe(false);
    expect(button("Not now")?.disabled).toBe(false);
    await click(button("Not now"));
    expect(document.querySelector("[data-door]")).toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe("ana@fieldwork.test");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("an unreadable invite still shows the door, says what is unknown, and Accept is the person's choice", async () => {
    fetchMock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
    const join = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "acct_1" });
    await openInviteForm();
    await click(button("Continue"));
    await settle();
    expect(text()).toContain("Mini could not reach the portal to read this invite.");
    expect(text()).toContain("Who invited you is not known");
    expect(join).not.toHaveBeenCalled();
  });

  it("a guest's door says Guest", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...PREVIEW, role: "guest" }), { status: 200 }));
    await openInviteForm();
    await click(button("Continue"));
    await settle();
    expect(text()).toMatch(/you will join as Guest/);
    expect(document.querySelector('[aria-label$=", guest"]')).toBeTruthy();
  });
});
