// @vitest-environment happy-dom
// The recovery-key step (D13) and Settings, Privacy and data, rendered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type DataProtectionStatus, type RecoveryDoc, type RetentionView } from "../../api/client";
import { RecoveryBody } from "../onboarding/Recovery";
import { Privacy } from "../settings/Privacy";
import { focusSetting } from "../settings/SettingsUi";
import { must } from "../../testSupport";

const KEY = "7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1";
const doc: RecoveryDoc = { key: KEY, fingerprint: "8F2A-61C0", clipboard: KEY, sheet: `MINI RECOVERY KEY\n${KEY}`, fileName: "mini-recovery-key-8f2a-61c0.txt", mime: "text/plain" };
const ready = (o: Partial<DataProtectionStatus> = {}): DataProtectionStatus => ({
  state: "ready", unlockedBy: "os", protection: "Standard", keystore: { backend: "secret-service", level: "Standard", available: true },
  recovery: { acknowledged: false, fingerprint: "8F2A-61C0" }, recoveryPending: true, hasPassphrase: false, hasOsSlot: true,
  migration: { needed: false, unsealed: 0, running: false }, ...o,
});
const retention: RetentionView = {
  classes: {
    transcripts: { days: 30, personDays: 30, default: 30, source: "default", orgMax: null, orgMin: null, locked: false },
    audit: { days: 7, personDays: 90, default: 90, source: "org_max", orgMax: 7, orgMin: null, locked: true },
    history: { days: 0, personDays: 0, default: 0, source: "default", orgMax: null, orgMin: null, locked: false },
  },
  preview: { count: 0, answered: null }, lastSweep: null,
};

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const text = () => root.textContent ?? "";
const button = (label: string | RegExp) => [...root.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent === label : label.test(b.textContent ?? "")));
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const click = async (el: Element | undefined) => { expect(el).toBeDefined(); await act(() => { (el as HTMLElement).click(); }); };

describe("onboarding: recovery key step", () => {
  it("shows the key with Copy, Download and Print and allows Continue only after it is confirmed", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready());
    vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: true, recovery: doc });
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: write } });
    const states: boolean[] = [];
    const toast = vi.fn();
    await act(() => { render(h(RecoveryBody, { toast, onReady: (r: boolean) => states.push(r) }), root); });
    await settle();
    expect(text()).toContain("7QX3");
    expect(text()).toContain("Key check 8F2A-61C0");
    for (const b of ["Copy", "Download", "Print"]) expect(button(b), b).toBeDefined();
    expect(states.at(-1)).toBe(false);
    await click(button("Copy"));
    expect(write).toHaveBeenCalledWith(KEY);
    expect(toast).toHaveBeenCalled();
    const box = root.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(() => { box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(states.at(-1)).toBe(true);
  });

  it("asks for a passphrase when this computer has no keychain, and never shows a key before that", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ state: "needs_setup", why: "no Secret Service is running" }));
    const rk = vi.spyOn(api, "dpRecoveryKey");
    await act(() => { render(h(RecoveryBody, { toast: () => {}, onReady: () => {} }), root); });
    await settle();
    expect(text()).toContain("no Secret Service is running");
    expect(text()).toContain("Choose a passphrase");
    expect(rk).not.toHaveBeenCalled();
    expect(button("Set passphrase")?.disabled).toBe(true);
  });

  it("shows the Locked screen with the recovery key option when the keychain entry is gone", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ state: "locked", reason: "os_key_lost", canUseRecovery: true, canUsePassphrase: false }));
    await act(() => { render(h(RecoveryBody, { toast: () => {}, onReady: () => {} }), root); });
    await settle();
    expect(text()).toContain("Mini cannot open your data");
    expect(button("Unlock with recovery key")).toBeDefined();
    expect(text()).toContain("Erase sealed data");
  });
});

describe("Settings: Privacy and data", () => {
  it("deletes browsing data only as far back as the chosen time range", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ recovery: { acknowledged: true }, recoveryPending: false }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    const clear = vi.spyOn(api, "clearBrowsingHistory").mockResolvedValue({ cleared: 12 });
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await settle();
    await click(button("Last hour"));
    await click(button("Delete history"));
    expect(document.body.textContent).toContain("Delete browsing history from the last hour?");
    const before = Date.now();
    await click([...document.querySelectorAll("button")].filter((b) => b.textContent === "Delete history").at(-1));
    await settle();
    const since = (clear.mock.calls[0][0] as { since: number }).since;
    expect(since).toBeGreaterThanOrEqual(before - 3_600_000 - 1000);
    expect(since).toBeLessThanOrEqual(Date.now() - 3_600_000);
    expect(text()).toContain("Cleared 12 visits.");
  });

  it("shows status, recovery key, passphrase, release gates, retention with the org lock, what is sealed and export", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ recovery: { acknowledged: true, fingerprint: "8F2A-61C0" }, recoveryPending: false }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "privacy.release.mcp": "deny" });
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [{ id: "chats", label: "Chats, agent runs and recipes", where: "x" }], visible: ["Settings, installed apps"], notProtected: [] });
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await settle();
    expect(text()).toContain("Privacy and data");
    expect(text()).toContain("Standard");
    expect(text()).toContain("Unlocked with this computer's keyring (Secret Service).");
    expect(text()).not.toMatch(/keychain.*Weak|Weak.*keychain/);
    // The key check is a detail: it waits in the row's "?" tip, and the row says the plain part.
    expect(text()).not.toContain("8F2A-61C0");
    await click(root.querySelector('[data-setting="recovery-key"] .set-help-btn') ?? undefined);
    expect(text()).toContain("key check 8F2A-61C0");
    expect(button("Make a new recovery key")).toBeDefined();
    expect(button("Add passphrase")).toBeDefined();
    expect(text()).toContain("Other AI assistants");
    // Simple first: the release gates wait under "More privacy options", closed until opened or searched for.
    const more = [...root.querySelectorAll<HTMLDetailsElement>("details.set-disc")].find((d) => d.textContent?.includes("Other AI assistants"));
    expect(more?.open).toBe(false);
    expect(more?.querySelector("summary")?.textContent).toContain("More privacy options");
    expect(text()).toContain("Your organisation limits this.");
    expect(text()).toContain("Now: 7 days");
    // Each keep-for choice is named by what it keeps, so a screen reader can tell them apart.
    for (const name of ["Keep chats, terminal text and voice transcripts", "Keep activity and request details", "Keep browsing history"]) {
      expect(root.querySelector(`select[aria-label="${name}"]`)).not.toBeNull();
    }
    expect(text()).toContain("Chats, agent runs and recipes");
    expect(text()).toContain("Settings, installed apps");
    expect(button("Export my data")).toBeDefined();
    expect(button("Delete history")).toBeDefined();
  });

  it("keeps a period set elsewhere in the list, and saves a new one only when Save is pressed", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ recovery: { acknowledged: true }, recoveryPending: false }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    const custom: RetentionView = { ...retention, classes: { ...retention.classes, transcripts: { ...retention.classes.transcripts, days: 45, personDays: 45 } } };
    vi.spyOn(api, "dpRetention").mockResolvedValue(custom);
    const save = vi.spyOn(api, "dpSaveRetention").mockResolvedValue(custom);
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await settle();
    const sel = must(root.querySelector<HTMLSelectElement>('[data-setting="retention-transcripts"] select'), "period");
    expect([...sel.options].map((o) => o.textContent)).toEqual(["30 days", "45 days", "90 days", "1 year", "Until I delete it"]);
    expect(sel.value).toBe("45");
    const press = must(root.querySelector('[data-setting="retention"]'), "group").querySelector<HTMLButtonElement>("button.primary, button");
    expect(press?.disabled).toBe(true);
    await act(() => { sel.value = "0"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(save).not.toHaveBeenCalled();
    await click(press ?? undefined);
    expect(save).toHaveBeenCalledWith({ transcripts: 0 });
  });

  it("keeps a time that was picked and not saved while another page is looked at, says so, and lets it go with Cancel", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ recovery: { acknowledged: true }, recoveryPending: false }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    const save = vi.spyOn(api, "dpSaveRetention");
    const open = async () => { await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); }); await settle(); };
    const row = () => must(root.querySelector('[data-setting="retention-transcripts"]'), "row");
    const pick = () => must(row().querySelector("select"), "period");
    await open();
    expect(text()).not.toContain("Not saved yet.");
    await act(() => { pick().value = "0"; pick().dispatchEvent(new Event("change", { bubbles: true })); });
    expect(text()).toContain("Not saved yet.");
    expect(row().textContent).toContain("Now: 30 days.");
    await act(() => { render(null, root); });
    await open();
    expect(pick().value).toBe("0");
    expect(text()).toContain("Not saved yet.");
    await click([...must(root.querySelector('[data-setting="retention"]'), "group").querySelectorAll("button")].find((b) => b.textContent === "Cancel"));
    expect(pick().value).toBe("30");
    expect(text()).not.toContain("Not saved yet.");
    expect(save).not.toHaveBeenCalled();
  });

  it("shows the first recovery key to whoever has not saved it, instead of asking for another one", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready());
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: true, recovery: doc });
    const regen = vi.spyOn(api, "dpRegenerate"), saved = vi.spyOn(api, "dpAcknowledge").mockResolvedValue(ready());
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await settle();
    expect(button("Make a new recovery key")).toBeUndefined();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const inDialog = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === label);
    await click(button("Save recovery key"));
    await settle();
    expect(must(document.querySelector('[role="dialog"]'), "dialog").textContent).toContain("7QX3");
    await click(inDialog("Later"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(saved).not.toHaveBeenCalled();
    await click(button("Save recovery key"));
    await settle();
    const box = must(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]'), "box");
    expect(inDialog("Done")?.disabled).toBe(true);
    await act(() => { box.checked = true; box.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(inDialog("Done"));
    expect(saved).toHaveBeenCalledTimes(1);
    expect(regen).not.toHaveBeenCalled();
  });

  it("goes on to the recovery key when the passphrase was chosen here, as its words say", async () => {
    let state = ready({ state: "needs_setup", why: "no keyring is running" });
    vi.spyOn(api, "dpStatus").mockImplementation(async () => state);
    vi.spyOn(api, "dpSetup").mockImplementation(async () => { state = ready({ hasPassphrase: true, hasOsSlot: false }); return state; });
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    vi.spyOn(api, "dpRecoveryKey").mockResolvedValue({ pending: true, recovery: doc });
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await settle();
    // Where the data lives is said once, under what has to be done first.
    expect(root.querySelectorAll('[data-setting="data-location-link"]').length).toBe(1);
    for (const f of root.querySelectorAll<HTMLInputElement>('input[type="password"]')) await act(() => { f.value = "a long enough phrase"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button("Set passphrase"));
    await settle();
    await settle();
    expect(must(document.querySelector('[role="dialog"]'), "dialog").textContent).toContain("7QX3");
  });

  it("puts what Mini keeps and the rarer choices behind folds that a search jump opens", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ recovery: { acknowledged: true }, recoveryPending: false }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await settle();
    const fold = (name: string) => must(root.querySelector<HTMLDetailsElement>(`details[data-more="${name}"]`), name);
    for (const id of ["protection", "recovery-key", "lock-now", "delete-history-range", "delete-history", "retention"]) expect(root.querySelector(`[data-setting="${id}"]`)?.closest("details"), id).toBeNull();
    for (const [name, id] of [["privacy-kept", "data-location-link"], ["privacy-more", "export-data"], ["clear-more", "delete-history-who"]] as const) {
      expect(fold(name).open, name).toBe(false);
      await act(() => { expect(focusSetting(id, root), id).toBe(true); });
      expect(fold(name).open, name).toBe(true);
    }
  });

  it("regenerating the recovery key explains the rotation and shows the new key once", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ recovery: { acknowledged: true }, recoveryPending: false }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    const regen = vi.spyOn(api, "dpRegenerate").mockResolvedValue({ recovery: { ...doc, key: KEY.replace("7QX3", "ZZZ3") } });
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await settle();
    await click(button("Make a new recovery key"));
    expect(document.body.textContent).toContain("The old key stops working at once.");
    await click([...document.querySelectorAll("button")].find((b) => b.textContent === "Make new key"));
    await settle();
    expect(regen).toHaveBeenCalledWith(true);
    expect(document.body.textContent).toContain("ZZZ3");
    const done = [...document.querySelectorAll("button")].find((b) => b.textContent === "Done") as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    // Done is the only way out: no Close button that does nothing, and Escape and the scrim leave the key on screen.
    const dialog = document.querySelector('[role="dialog"][aria-label="Your new recovery key"]');
    expect(dialog).not.toBeNull();
    expect(must(dialog, "dialog").querySelector('button[aria-label="Close"]')).toBeNull();
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(() => { (document.querySelector(".mini-scrim") as HTMLElement | null)?.click(); });
    expect(document.body.textContent).toContain("ZZZ3");
    expect(document.querySelector('[role="dialog"][aria-label="Your new recovery key"]')).not.toBeNull();
  });
});

describe("Settings: a shorter time in How long Mini keeps things", () => {
  it("says before Save what is deleted for good, and says nothing for a longer time", async () => {
    vi.spyOn(api, "dpStatus").mockResolvedValue(ready({ recovery: { acknowledged: true }, recoveryPending: false }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "dpSealed").mockResolvedValue({ sealed: [], visible: [], notProtected: [] });
    vi.spyOn(api, "dpRetention").mockResolvedValue(retention);
    const save = vi.spyOn(api, "dpSaveRetention").mockResolvedValue(retention);
    await act(() => { render(h(Privacy, { navigate: () => {}, toast: () => {} } as never), root); });
    await vi.waitFor(() => must(root.querySelector('[data-setting="retention-history"] select'), "period"));
    const pick = (id: string, v: string) => act(() => { const s = must(root.querySelector<HTMLSelectElement>(`[data-setting="retention-${id}"] select`), id); s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); });
    const line = () => must(root.querySelector('[data-testid="retention-shorter"]'), "the line").textContent;
    expect(line()).toBe("");
    await pick("transcripts", "90");
    expect(line()).toBe("");
    await pick("history", "30");
    expect(line()).toBe("Once you save, browsing history older than 30 days is deleted for good within a day.");
    expect(save).not.toHaveBeenCalled();
    await pick("history", "0");
    expect(line()).toBe("");
  });
});
