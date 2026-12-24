// @vitest-environment happy-dom
// Round one hundred and ninety: the Trust ledger's Sort list offers Last used (spec 6.11 "sort by soonest expiry (default) or
// last used") where the host counts uses. The most recently used lines come first and those not used yet after them, each row
// then says "Used 3 times, last 2 Dec" or "Not used yet", and the status line says how the list reads. It only reorders what is
// shown: nothing is struck, restored, granted or stored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Rule, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
let root: HTMLElement;
let lines: HostTrustLine[] | null = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  // Round two hundred and twenty: each test opens the ledger with nothing picked yet this session.
  forgetLedgerPicks();
  lines = [
    line({ uses: 4, lastUsedAt: Date.now() - 9 * DAY }),
    line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, action: "mail.*", where: "*", whereLabel: "Anywhere", expiresAt: Date.now() + 5 * DAY }),
    line({ id: "rule:r3", ref: { store: "rule", id: "r3" }, action: "files.*", where: "*", whereLabel: "Anywhere", uses: 1, lastUsedAt: Date.now() - DAY, expiresAt: Date.now() + 25 * DAY }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => (lines ? { lines } : null)) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (rules: Rule[] = []) => {
  act(() => { render(h(TrustLedger, { rules, orgNameOf: () => undefined, reload: () => {}, toast: vi.fn() }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const sortList = () => must(root.querySelector<HTMLSelectElement>('select[aria-label="Sort"]'));
const pick = (v: string) => act(() => { const el = sortList(); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); });
const options = () => [...sortList().options].map((o) => o.textContent);
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const order = () => rows().map((r) => r.id);
const used = () => rows().map((r) => r.querySelector(".tl-used")?.textContent ?? null);
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";

describe("sort by last used in the Trust ledger", () => {
  it("lists the most recently used first, then the lines not used yet, each row saying how often and when", async () => {
    await mount();
    expect(options()).toEqual(["Ends soonest", "Newest", "Last used"]);
    expect(order()).toEqual(["tl-line-rule_r2", "tl-line-rule_r1", "tl-line-rule_r3"]);
    expect(used()).toEqual([null, null, null]);
    pick("used");
    await flush();
    expect(sortList().value).toBe("used");
    expect(order()).toEqual(["tl-line-rule_r3", "tl-line-rule_r1", "tl-line-rule_r2"]);
    const [first, second, third] = used();
    expect(first).toMatch(/^Used 1 time, last /);
    expect(second).toMatch(/^Used 4 times, last /);
    expect(third).toBe("Not used yet");
    expect(said()).toBe("Sorted by last used, most recent first. 1 permission not used yet comes after them.");
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("goes back to ends soonest with the chips gone and the status line quiet", async () => {
    await mount();
    pick("used");
    await flush();
    pick("expiry");
    await flush();
    expect(order()).toEqual(["tl-line-rule_r2", "tl-line-rule_r1", "tl-line-rule_r3"]);
    expect(used()).toEqual([null, null, null]);
    expect(said()).toBe("");
  });

  it("keeps a struck line last and counts only live lines in its words", async () => {
    lines = [...(lines ?? []), line({ id: "rule:r4", ref: { store: "rule", id: "r4" }, action: "chat.*", where: "*", whereLabel: "Anywhere", uses: 9, lastUsedAt: Date.now() - 60_000, status: "revoked", revokedAt: Date.now() - DAY })];
    await mount();
    pick("used");
    await flush();
    expect(order()).toEqual(["tl-line-rule_r3", "tl-line-rule_r1", "tl-line-rule_r2", "tl-line-rule_r4"]);
    expect(said()).toBe("Sorted by last used, most recent first. 1 permission not used yet comes after them.");
  });

  it("sorts Blocks the same way and keeps the order with a search", async () => {
    lines = [
      line({ id: "rule:b1", ref: { store: "rule", id: "b1" }, decision: "deny", action: "notes.delete.v1", where: "*", whereLabel: "Anywhere" }),
      line({ id: "rule:b2", ref: { store: "rule", id: "b2" }, decision: "deny", action: "notes.share.v1", where: "*", whereLabel: "Anywhere", uses: 2, lastUsedAt: Date.now() - DAY }),
      line({ id: "rule:y1", ref: { store: "rule", id: "y1" }, action: "mail.*", where: "*", whereLabel: "Anywhere" }),
    ];
    await mount();
    act(() => { must([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === "Blocked")).click(); });
    await flush();
    pick("used");
    await flush();
    expect(order()).toEqual(["tl-line-rule_b2", "tl-line-rule_b1"]);
    expect(said()).toBe("Sorted by last used, most recent first. 1 rule not used yet comes after them.");
    act(() => { const el = must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]')); el.value = "notes"; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect(order()).toEqual(["tl-line-rule_b2", "tl-line-rule_b1"]);
  });

  it("does not offer Last used to an older host whose lines come from rules", async () => {
    lines = null;
    await mount([{ id: "r1", actorKind: "agent", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: Date.now() - DAY }]);
    expect(rows()).toHaveLength(1);
    expect(options()).toEqual(["Ends soonest", "Newest"]);
    expect(root.querySelector(".tl-used")).toBeNull();
  });
});
