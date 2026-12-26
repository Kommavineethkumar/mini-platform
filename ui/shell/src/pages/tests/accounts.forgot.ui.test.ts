// @vitest-environment happy-dom
// Operator-assisted recovery is distinct from registering or joining a portal.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ConnectDialog } from "../settings/Accounts";
import { HostError, api } from "../../api/client";

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); });

async function open(mode?: "signin" | "invite" | "create") {
  root = document.createElement("div");
  document.body.appendChild(root);
  const r = root;
  await act(() => { render(h(ConnectDialog, { onClose: vi.fn(), onDone: vi.fn(), initial: mode ? { mode } : undefined }), r); });
}
const line = () => document.querySelector('[data-testid="forgot-password"]');

describe("forgotten portal password", () => {
  it("shows what a person can do under the password in sign-in mode, in plain words", async () => {
    await open();
    const el = line();
    expect(el?.textContent).toBe("Forgot your password? Ask whoever runs your organisation's portal for a recovery code, then choose Recover account. A work account's password is reset where you sign in to work.");
    expect(el?.textContent).not.toMatch(/!/);
    const pw = document.querySelector('input[name="password"]');
    expect(pw && el && (pw.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  });

  it("is not shown when creating an account or joining with an invite", async () => {
    await open("create");
    expect(line()).toBeNull();
    render(null, root as HTMLDivElement); root?.remove(); document.body.innerHTML = "";
    await open("invite");
    expect(line()).toBeNull();
  });

  it("offers recovery with a secret field, without asking for a new account", async () => {
    await open();
    const tab = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Recover account");
    await act(() => { (tab as HTMLElement).click(); });
    const code = document.querySelector('input[name="recoveryCode"]') as HTMLInputElement;
    expect(code?.type).toBe("password");
    expect(document.querySelector('input[name="name"]')).toBeNull();
    expect(document.body.textContent).toContain("15 minutes");
  });

  it("sends the recovery code for the existing account, never a new registration", async () => {
    const connect = vi.spyOn(api, "connectAccount").mockResolvedValue({ id: "existing" });
    await open();
    const tab = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Recover account");
    await act(() => { (tab as HTMLElement).click(); });
    const fill = async (name: string, value: string) => {
      const el = document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
      await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await fill("portal", "https://portal.example.test");
    await fill("email", "user@example.test");
    await fill("password", "new-password");
    await fill("recoveryCode", "TEST-CODE");
    const submit = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Reset password and sign in");
    await act(async () => { (submit as HTMLElement).click(); await Promise.resolve(); });
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({
      portalUrl: "https://portal.example.test", email: "user@example.test",
      password: "new-password", recoveryCode: "TEST-CODE",
    }), expect.anything());
    expect(connect.mock.calls[0][0]).not.toHaveProperty("register");
  });

  it("clears a submitted code when the person stops waiting and does not replay it", async () => {
    let finish!: (value: { id:string }) => void;
    const pending = new Promise<{ id:string }>(resolve => { finish = resolve; });
    const connect = vi.spyOn(api, "connectAccount").mockReturnValue(pending);
    await open();
    const button = (label: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    await act(() => button("Recover account")?.click());
    const fill = async (name: string, value: string) => {
      const el = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (!el) throw new Error(`Missing ${name}`);
      await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles:true })); });
    };
    await fill("portal", "https://portal.example.test");
    await fill("email", "user@example.test");
    await fill("password", "new-password");
    await fill("recoveryCode", "FIXTURE-CODE");
    await act(() => button("Reset password and sign in")?.click());
    expect(connect).toHaveBeenCalledTimes(1);
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", cancelable:true })); });
    expect(document.querySelector<HTMLInputElement>('input[name="recoveryCode"]')?.value).toBe("");
    expect(document.body.textContent).toContain("The reset may still have completed");
    await act(async () => { finish({id:"existing"}); await pending; });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("try your new password");
  });

  it("appears and disappears as the mode is switched", async () => {
    await open();
    expect(line()).not.toBeNull();
    const tab = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
    await act(() => { (tab("Create an account") as HTMLElement).click(); });
    expect(line()).toBeNull();
    await act(() => { (tab("Sign in") as HTMLElement).click(); });
    expect(line()).not.toBeNull();
  });
});

describe("a portal that could not be reached", () => {
  it("is said right under the address, which takes the keyboard, and not at the end of the form", async () => {
    vi.spyOn(api, "connectAccount").mockRejectedValue(new HostError(502, { code: "upstream_error", message: "Could not reach the portal: io: failed to lookup address information" } as never));
    await open();
    const fill = async (name: string, value: string) => {
      const el = document.querySelector(`input[name="${name}"]`) as HTMLInputElement;
      await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await fill("portal", "https://portal.example.test");
    await fill("email", "user@example.test");
    await fill("password", "a-password");
    const submit = [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Sign in").pop();
    await act(async () => { (submit as HTMLElement).click(); await new Promise((r) => setTimeout(r, 0)); });
    const note = document.querySelector("#connect-error"), portal = document.querySelector('input[name="portal"]'), email = document.querySelector('input[name="email"]');
    expect(note?.textContent).toBe("Mini could not find that portal address. Check that you are online and that the address is right.");
    expect(document.querySelectorAll("#connect-error")).toHaveLength(1);
    expect(document.activeElement).toBe(portal);
    expect(portal && note && portal.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(email && note && note.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
