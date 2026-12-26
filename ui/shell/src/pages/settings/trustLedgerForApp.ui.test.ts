// @vitest-environment happy-dom
// Round one hundred and ninety-nine: the Trust ledger narrowed to one app (`forApp`), as the sheet a pane opens shows it
// (TRUST-SPEC.md 6.11). Only the lines that reach the app show, Yeses and Blocks alike, with every control as in Settings;
// Add a line and the Pi row stay in the whole ledger. A strike is still only the person's press, through the ledger's call.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import type { LedgerApp } from "./trustForApp";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] };
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  // Round two hundred and thirty-two: the tab and the search are remembered per place; each test starts with nothing picked.
  forgetLedgerPicks();
  lines = [
    line("rule:n1"),
    line("req:t1", { ref: { store: "request", id: "t1" }, source: "task", action: "notes.*", expiresAt: Date.now() + 5 * DAY }),
    line("rule:m1", { action: "mail.send.v1", kind: "send" }),
    line("grant:g1", { ref: { store: "grant", id: "g1" }, source: "app", who: { kind: "app", name: "Notes", id: "dev.mini.notes" }, action: "cap:net.fetch", kind: "site" }),
    line("rule:b1", { decision: "deny", kind: "delete", action: "notes.delete.v1" }),
    line("rule:b2", { decision: "deny", kind: "delete", action: "mail.delete.v1" }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(async (id: string) => { const l = lines.find((x) => x.id === id); if (l) Object.assign(l, { status: "revoked", revokedAt: Date.now() }); });
  restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (forApp?: LedgerApp) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const order = () => rows().map((r) => r.id).sort();
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const tab = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === text));

describe("the Trust ledger for one app", () => {
  it("shows only the lines that reach the app, with its own ids, and leaves out Add a line and the Pi row", async () => {
    await mount(NOTES);
    expect(order()).toEqual(["tl-app-tl-line-grant_g1", "tl-app-tl-line-req_t1", "tl-app-tl-line-rule_n1"]);
    expect(button("Add a permission")).toBeUndefined();
    expect(root.querySelector("li.tl-row.static")).toBeNull();
    expect(root.querySelector('[data-setting="trust"]')).toBeNull();
    act(() => { tab("Blocked").click(); });
    await flush();
    expect(order()).toEqual(["tl-app-tl-line-rule_b1"]);
    expect(root.querySelector(".tl-summary")?.textContent).toBe("1 rule.");
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("is the whole ledger as before without an app", async () => {
    await mount();
    expect(order()).toEqual(["tl-line-grant_g1", "tl-line-req_t1", "tl-line-rule_m1", "tl-line-rule_n1"]);
    expect(button("Add a permission")).toBeDefined();
    expect(root.querySelector("li.tl-row.static")).not.toBeNull();
    expect(root.querySelector('[data-setting="trust"]')).not.toBeNull();
  });

  it("strikes a line only on the person's press, and keeps the keyboard on its Restore", async () => {
    await mount(NOTES);
    const row = must(root.querySelector<HTMLElement>("#tl-app-tl-line-rule_n1"));
    act(() => { must(row.querySelector<HTMLButtonElement>(".tl-strike")).click(); });
    await flush(); await flush(); await flush();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke.mock.calls[0]?.[0]).toBe("rule:n1");
    const after = must(root.querySelector<HTMLElement>("#tl-app-tl-line-rule_n1"));
    expect(document.activeElement).toBe(after.querySelector(".tl-restore"));
    expect(restore).not.toHaveBeenCalled();
  });

  it("says so when no line reaches the app", async () => {
    lines = [line("rule:m1", { action: "mail.send.v1", kind: "send" })];
    await mount(NOTES);
    expect(rows()).toEqual([]);
    expect(root.textContent).toContain("Nothing yet for Notes");
    expect(root.textContent).toContain("When you allow something here for longer than once, it shows in this list.");
  });
});
