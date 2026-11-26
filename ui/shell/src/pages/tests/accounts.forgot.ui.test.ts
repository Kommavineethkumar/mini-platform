// @vitest-environment happy-dom
// The Connect form's line for a forgotten password: the portal has no reset, so sign-in says what a person can do,
// and the create-account and invite modes (where it makes no sense) do not show it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { ConnectDialog } from "../settings/Accounts";

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; document.body.innerHTML = ""; });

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
    expect(el?.textContent).toBe("Forgot your password? The portal cannot reset it. Ask the person who runs your portal to invite you again with a different email address.");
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
