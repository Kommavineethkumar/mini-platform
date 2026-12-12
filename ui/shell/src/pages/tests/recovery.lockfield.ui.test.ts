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
    await click(button("Recovery key"));
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.body.textContent).not.toContain(said);
  });

  it("keeps the erase confirmation behind a second, separate action", async () => {
    const erase = vi.spyOn(api, "dpErase").mockResolvedValue(st);
    await open();
    await click(button("Erase sealed data"));
    expect(erase).not.toHaveBeenCalled();
    expect(document.body.textContent).toMatch(/deletes your chats, agent memory, terminal text, history/);
    expect([...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Erase sealed data").length).toBe(2);
  });
});
