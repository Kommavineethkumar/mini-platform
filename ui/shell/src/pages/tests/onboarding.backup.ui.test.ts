// @vitest-environment happy-dom
// Setup on a new computer: "I have a Mini backup" on the first screen, the restore, and the one screen after it that leads in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type MissingApp, type RestorePreview, type RestoreReport } from "../../api/client";
import { OnboardingPage } from "../onboarding";
import { PROGRESS_KEY } from "../onboarding/logic";

let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.removeItem(PROGRESS_KEY);
  // The shell's background loads are not under test: they fail quietly instead of reaching a port.
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  vi.stubGlobal("WebSocket", class { onmessage?: unknown; onopen?: unknown; onclose?: unknown; onerror?: unknown; close() {} });
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "local:ws_1", name: "My Workspace" }], accounts: [], active: { workspace: "local:ws_1" } } as never);
  vi.spyOn(api, "apps").mockResolvedValue([]);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "providers").mockResolvedValue([] as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "dpStatus").mockResolvedValue({ state: "ready", recoveryPending: false } as never);
  vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: false });
  vi.spyOn(api, "dpBackupInspect").mockResolvedValue({ version: 1, createdAt: Date.UTC(2026, 0, 2), wrap: "passphrase", producer: "mini 0.1.0" });
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; localStorage.removeItem(PROGRESS_KEY); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const all = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const settle = async (ms = 30) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const click = async (label: string) => { await vi.waitFor(() => expect(button(label), label).toBeDefined(), { timeout: 10_000 }); await act(() => { button(label)?.click(); }); await settle(); };
const noted = { add: 0, here: 0 };
const preview: RestorePreview = {
  madeAt: Date.UTC(2026, 0, 2), leftOut: [],
  apps: [{ id: "dev.mini.notes", name: "Notes", installed: true, add: 12, same: 0, differ: 0, backupNewer: 0, hereNewer: 0 }],
  workspaces: noted, activity: noted, requests: noted, history: noted, vault: null, wayBack: { keep: true, newer: true, days: 30 },
};
const report = (missingApps: MissingApp[]): { restored: RestoreReport } => ({ restored: { kv: { restored: 12, skipped: 0, replaced: 0, added: 12 }, missingApps } });

describe("I have a Mini backup", () => {
  it("is a quiet button on the first screen; the restore ends on one screen that says what came back and leads in", async () => {
    vi.spyOn(api, "dpRestorePreview").mockResolvedValue(preview);
    const restore = vi.spyOn(api, "dpRestore").mockResolvedValue(report([{ id: "dev.mini.bills", name: "Bills", from: "file", add: false }]));
    const install = vi.spyOn(api, "install");
    await act(() => { render(h(OnboardingPage, { navigate: () => {} } as never), root); }); await settle();
    await click("I have a Mini backup");
    await vi.waitFor(() => expect(document.querySelector(".mini-file-in")).toBeTruthy(), { timeout: 10_000 });
    const file = document.querySelector(".mini-file-in") as HTMLInputElement;
    Object.defineProperty(file, "files", { value: [new File(["abc"], "mine.minibackup")], configurable: true });
    await act(() => { file.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Backup passphrase"));
    const phrase = document.getElementById(label?.getAttribute("for") ?? "") as HTMLInputElement;
    await act(() => { phrase.value = "the phrase I chose"; phrase.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("See what is inside");
    await click("Restore");
    expect(restore).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(document.querySelector("h1")?.textContent).toBe("Your backup is here"));
    // Read out from its heading, with the way back named and what is missing said. Nothing installs by itself.
    expect(document.activeElement).toBe(document.querySelector("h1"));
    expect(all()).toContain("You can undo this in Settings, under Privacy and security.");
    await vi.waitFor(() => expect(all()).toContain("Bills"), { timeout: 10_000 });
    expect(install).not.toHaveBeenCalled();
    expect(button("Open Mini")).toBeDefined();
    expect(button("I have a Mini backup")).toBeUndefined();
  }, 60_000);
});
