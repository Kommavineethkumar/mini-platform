// @vitest-environment happy-dom
// The locked panel: a refusal of what was typed sits under that field (and is announced there), and it does not follow
// the person to the other way of unlocking.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api, type DataProtectionStatus } from "../../api/client";
import { LockedPanel } from "../onboarding/Recovery";

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; vi.restoreAllMocks(); });

const st = { state: "locked", reason: "needs_passphrase", canUsePassphrase: true, canUseRecovery: true, canRetryOs: false } as unknown as DataProtectionStatus;
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLElement;
const tab = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="tablist"][aria-label="Unlock with"] [role="tab"]')].find((b) => b.textContent?.trim() === label) as HTMLElement;
const click = async (el: HTMLElement) => { await act(() => { el.click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const type = async (v: string) => { await act(() => { const i = document.querySelector("input") as HTMLInputElement; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

async function open() {
  root = document.createElement("div"); document.body.appendChild(root); const r = root;
  await act(() => { render(h(LockedPanel, { st, onUnlocked: vi.fn() }), r); });
}

describe("locked panel errors", () => {
  it("puts a refused passphrase under the field, then drops it when the person switches to the recovery key", async () => {
    vi.spyOn(api, "dpUnlock").mockRejectedValue(new HostError(401, { code: "unauthenticated", message: "That passphrase is not correct." } as never));
    await open();
    await type("nope"); await click(button("Unlock"));
    const input = document.querySelector("input") as HTMLInputElement;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const alert = document.querySelector('[role="alert"]');
    const said = alert?.textContent ?? "";
    expect(said.length).toBeGreaterThan(10);
    expect(input.getAttribute("aria-describedby")).toContain(alert?.id ?? "none");
    await click(tab("Recovery key"));
    expect(tab("Recovery key").getAttribute("aria-selected")).toBe("true");
    expect(tab("Passphrase").getAttribute("aria-selected")).toBe("false");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.body.textContent).not.toContain(said);
  });

  it("offers the two ways to unlock as one labelled tab list, with Unlock the only primary button", async () => {
    await open();
    expect(document.querySelector('[role="tablist"]')?.getAttribute("aria-label")).toBe("Unlock with");
    expect(tab("Passphrase").getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll(".btn.primary").length).toBe(1);
    expect(button("Unlock").classList.contains("primary")).toBe(true);
    await click(tab("Recovery key"));
    expect(document.querySelectorAll(".btn.primary").length).toBe(1);
    expect(button("Unlock with recovery key").classList.contains("primary")).toBe(true);
  });

  it("keeps the erase confirmation behind a second, separate action", async () => {
    const erase = vi.spyOn(api, "dpErase").mockResolvedValue(st);
    await open();
    const toggle = button("Erase sealed data…");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await click(toggle);
    expect(erase).not.toHaveBeenCalled();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.body.textContent).toMatch(/deletes your chats, saved passwords .*, agent memory, terminal text, history/);
    // The confirm has its own name, is described by the warning, and the warning takes focus first.
    const confirm = button("Erase for good");
    const warning = document.getElementById(confirm.getAttribute("aria-describedby") ?? "none");
    expect(warning?.textContent).toMatch(/deletes your chats/);
    expect(document.activeElement).toBe(warning);
    await click(confirm);
    expect(erase).toHaveBeenCalledTimes(1);
  });
});
