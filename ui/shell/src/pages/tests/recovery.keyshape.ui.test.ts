// @vitest-environment happy-dom
// The recovery key field on the locked panel: the expected shape under it, a mark once the typed text has that shape,
// and no change to when Unlock can be pressed. The shape is never a claim that the key is the right one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api, type DataProtectionStatus } from "../../api/client";
import { LockedPanel } from "../onboarding/Recovery";
import { RECOVERY_KEY_CHARS, recoveryKeyHint, recoveryKeyShape } from "../onboarding/recoveryModel";

// A key in the host's printed form: 14 groups of 4 from its alphabet (crates/mini-seal/src/recovery.rs).
const KEY = "0123-4567-89AB-CDEF-GHJK-MNPQ-RSTV-WXYZ-0123-4567-89AB-CDEF-GHJK-MNPQ";

describe("recoveryKeyShape", () => {
  it("counts what the host counts: dashes, underscores, spaces and capitals do not matter", () => {
    expect(recoveryKeyShape("")).toEqual({ state: "empty", count: 0 });
    expect(recoveryKeyShape(" - _\n")).toEqual({ state: "empty", count: 0 });
    expect(recoveryKeyShape("0123-45")).toEqual({ state: "short", count: 6 });
    expect(recoveryKeyShape(KEY)).toEqual({ state: "ok", count: RECOVERY_KEY_CHARS });
    expect(recoveryKeyShape(`  ${KEY.toLowerCase().replace(/-/g, " ")}\n`).state).toBe("ok");
    expect(recoveryKeyShape(KEY.replace(/-/g, "")).state).toBe("ok");
    expect(recoveryKeyShape(KEY.replace(/-/g, "_")).state).toBe("ok");
    expect(recoveryKeyShape(`${KEY}-0123`)).toEqual({ state: "long", count: 60 });
  });

  it("takes the look-alikes the host reads (O, I, L) and names a character it would refuse, with its position", () => {
    expect(recoveryKeyShape(KEY.replace(/0/g, "O").replace(/1/g, "l")).state).toBe("ok");
    expect(recoveryKeyShape(KEY.replace(/1/g, "I")).state).toBe("ok");
    expect(recoveryKeyShape("0123-4U67")).toEqual({ state: "bad", count: 6, char: "U", position: 6 });
    expect(recoveryKeyShape("01.3")).toMatchObject({ state: "bad", char: ".", position: 3 });
    // the host uppercases ASCII only, so a dotless i is not an I
    expect(recoveryKeyShape("0ı")).toMatchObject({ state: "bad", position: 2 });
  });

  it("says the shape in plain sentences and never that the key is correct", () => {
    expect(recoveryKeyHint(recoveryKeyShape(""))).toBe("14 groups of 4 letters and numbers, 56 in all. Capitals, dashes and spaces do not matter.");
    expect(recoveryKeyHint(recoveryKeyShape("0123-45"))).toBe("6 of 56 characters. Capitals, dashes and spaces do not matter.");
    expect(recoveryKeyHint(recoveryKeyShape(`${KEY}-0123`))).toBe("60 characters, and a recovery key has 56. Look for a group typed twice.");
    expect(recoveryKeyHint(recoveryKeyShape("0123-4U67"))).toBe('A recovery key does not use "U". Check character 6.');
    const ok = recoveryKeyHint(recoveryKeyShape(KEY));
    expect(ok).toBe("56 of 56 characters, the right shape. Mini checks the key itself when you unlock.");
    for (const s of ["", "0123", KEY, `${KEY}0`, "U"]) expect(recoveryKeyHint(recoveryKeyShape(s))).not.toMatch(/!|correct|valid key/i);
  });
});

let root: HTMLDivElement | undefined;
afterEach(() => { if (root) render(null, root); root?.remove(); root = undefined; vi.restoreAllMocks(); });

const st = { state: "locked", reason: "os_key_lost", canUsePassphrase: false, canUseRecovery: true, canRetryOs: false } as unknown as DataProtectionStatus;
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const click = async (el: HTMLElement) => { await act(() => { el.click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const type = async (v: string) => { await act(() => { const i = document.querySelector("input") as HTMLInputElement; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const input = () => document.querySelector("input") as HTMLInputElement;
const hint = () => document.getElementById(input().getAttribute("aria-describedby") ?? "none");
const shape = () => document.querySelector(".rk-keyfield")?.getAttribute("data-shape");

async function open() {
  root = document.createElement("div"); document.body.appendChild(root); const r = root;
  await act(() => { render(h(LockedPanel, { st, onUnlocked: vi.fn() }), r); });
}

describe("Locked panel, recovery key field", () => {
  it("shows the expected shape under the field before anything is typed, tied to the input", async () => {
    await open();
    expect(shape()).toBe("empty");
    expect(hint()?.textContent).toBe("14 groups of 4 letters and numbers, 56 in all. Capitals, dashes and spaces do not matter.");
    expect(hint()?.querySelector("svg")).toBeNull();
    expect(input().getAttribute("aria-invalid")).toBeNull();
    // With the recovery key the only way in, there is no "Unlock with" choice to make.
    expect(document.querySelector('[role="radiogroup"]')).toBeNull();
    expect(document.querySelector('[role="radio"]')).toBeNull();
  });

  it("counts as the person types and marks the field once the shape is right", async () => {
    await open();
    await type("0123-45");
    expect(shape()).toBe("short");
    expect(hint()?.textContent).toContain("6 of 56 characters");
    expect(hint()?.querySelector("svg")).toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("");
    await type(KEY.toLowerCase());
    expect(shape()).toBe("ok");
    expect(hint()?.textContent).toContain("the right shape");
    expect(hint()?.querySelector("svg")).not.toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("The key has the right shape.");
    // a hint, not an error: nothing is announced as wrong
    expect(input().getAttribute("aria-invalid")).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("does not gate Unlock on the shape: any typed text can be sent, as before", async () => {
    const unlock = vi.spyOn(api, "dpUnlock").mockRejectedValue(new HostError(400, { code: "invalid_input", message: "That recovery key is too short." } as never));
    await open();
    expect(button("Unlock with recovery key").disabled).toBe(true);
    await type("0123-4U67");
    expect(shape()).toBe("bad");
    expect(hint()?.textContent).toBe('A recovery key does not use "U". Check character 6.');
    expect(button("Unlock with recovery key").disabled).toBe(false);
    await click(button("Unlock with recovery key"));
    expect(unlock).toHaveBeenCalledWith({ recoveryKey: "0123-4U67" });
  });

  it("gives the line under the field to the host's refusal, even when the shape was right", async () => {
    // the host refuses a wrong key with 400 invalid_input (crates/mini-host/src/protect.rs:63), whose message is shown as sent
    vi.spyOn(api, "dpUnlock").mockRejectedValue(new HostError(400, { code: "invalid_input", message: "That recovery key does not open this data." } as never));
    await open();
    await type(KEY);
    await click(button("Unlock with recovery key"));
    const alert = document.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("does not open this data");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(document.body.textContent).not.toContain("the right shape");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("");
  });
});
