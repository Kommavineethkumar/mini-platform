// @vitest-environment happy-dom
// Round two hundred and thirty-eight: while What it can touch is on, the Trust ledger keeps the person's Sort, Source and list
// (Yeses or Blocks) per place across a reload of the same window, in that window's sessionStorage; the search is never written.
// With the lab off nothing is read or written and a reload forgets the picks, as before. A reload is the module's memory
// forgotten (`forgetLedgerPicks`) with the window's session storage kept.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { labTouch } from "../../state/labSignals";
import { TrustLedger } from "./TrustLedger";
import type { LedgerApp } from "./trustForApp";
import { PICK_STORAGE_KEY, forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] };
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;
let getItem: MockInstance<Storage["getItem"]>;
let setItem: MockInstance<Storage["setItem"]>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.create.v1", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  sessionStorage.clear();
  forgetLedgerPicks();
  labTouch.value = true;
  lines = [
    line("rule:n1", { uses: 2, lastUsedAt: Date.now() - 3 * DAY }),
    line("req:t1", { ref: { store: "request", id: "t1" }, source: "task", action: "notes.*", expiresAt: Date.now() + 5 * DAY, uses: 1, lastUsedAt: Date.now() - DAY }),
    line("rule:m1", { action: "mail.send.v1", kind: "send", expiresAt: Date.now() + 9 * DAY }),
    line("rule:m2", { action: "mail.send.v1", kind: "send", source: "guest", expiresAt: Date.now() + 12 * DAY }),
    line("rule:b1", { decision: "deny", kind: "delete", action: "notes.delete.v1" }),
    line("grant:g1", { ref: { store: "grant", id: "g1" }, decision: "deny", kind: "delete", source: "app", action: "files.delete.v1" }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  getItem = vi.spyOn(sessionStorage, "getItem");
  setItem = vi.spyOn(sessionStorage, "setItem");
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); sessionStorage.clear(); labTouch.value = false;
});

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (o: { forApp?: LedgerApp; focusLine?: string } = {}) => {
  act(() => { render(null, root); });
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp: o.forApp, focusLine: o.focusLine }), root); });
  await flush(); await flush();
};
/** A reload of the same window: the shell's memory goes, the window's session storage stays. */
const reload = async (o: { forApp?: LedgerApp; focusLine?: string } = {}) => { act(() => { render(null, root); }); forgetLedgerPicks(); await mount(o); };
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const sortList = () => must(root.querySelector<HTMLSelectElement>('select[aria-label="Sort"]'));
const sourceList = () => root.querySelector<HTMLSelectElement>('select[aria-label="Source"]');
const choose = (el: HTMLSelectElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); });
const order = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")].map((r) => r.id);
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const tab = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === text));
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
const typeSearch = (v: string) => act(() => { const el = search(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const keyCalls = (spy: { mock: { calls: readonly (readonly unknown[])[] } }) => spy.mock.calls.filter(([k]) => k === PICK_STORAGE_KEY).length;
const nothingChanged = () => { expect(revoke).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled(); };

describe("the Trust ledger's picks across a reload of the window", () => {
  it("opens Settings again sorted, on Blocks, with the source, but with no search, and never writes the search", async () => {
    await mount();
    choose(sortList(), "newest");
    tab("Blocked").click();
    await flush();
    choose(must(sourceList()), "app");
    typeSearch("files");
    await flush();
    expect(order()).toEqual(["tl-line-grant_g1"]);
    const kept = sessionStorage.getItem(PICK_STORAGE_KEY) ?? "";
    expect(kept).not.toContain("files");
    expect(JSON.parse(kept)).toEqual({ settings: { sort: "newest", source: "app", view: "blocks" } });
    await reload();
    expect(sortList().value).toBe("newest");
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
    expect(must(sourceList()).value).toBe("app");
    expect(search().value).toBe("");
    expect(order()).toEqual(["tl-line-grant_g1"]);
    expect(said()).toBe("Showing 1 rule marked App.");
    nothingChanged();
  });

  it("keeps a pane's sheet apart from Settings across the reload", async () => {
    await mount({ forApp: NOTES });
    choose(must(sourceList()), "task");
    await flush();
    await reload();
    expect(must(sourceList()).value).toBe("all");
    expect(order()).toHaveLength(4);
    await mount({ forApp: NOTES });
    expect(must(sourceList()).value).toBe("task");
    expect(order()).toEqual(["tl-app-tl-line-req_t1"]);
    nothingChanged();
  });

  it("opens whole after a reload when the stored source has no line here, and keeps it stored", async () => {
    await mount();
    choose(must(sourceList()), "guest");
    await flush();
    lines = lines.filter((l) => l.source !== "guest");
    await reload();
    expect(must(sourceList()).value).toBe("all");
    expect(said()).toBe("");
    expect(JSON.parse(sessionStorage.getItem(PICK_STORAGE_KEY) ?? "{}").settings.source).toBe("guest");
  });

  it("opens at the defaults when what is stored is not a set of picks", async () => {
    sessionStorage.setItem(PICK_STORAGE_KEY, JSON.stringify({ settings: { sort: "loudest", view: "everything", source: "<b>x</b>", query: "planted" } }));
    await mount();
    expect(sortList().value).toBe("expiry");
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    expect(search().value).toBe("");
    expect(order()).toHaveLength(4);
  });

  it("lets a link to a line open its own list without changing what is stored", async () => {
    await mount();
    tab("Blocked").click();
    await flush();
    const before = sessionStorage.getItem(PICK_STORAGE_KEY);
    await reload({ focusLine: "rule:n1" });
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    expect(sessionStorage.getItem(PICK_STORAGE_KEY)).toBe(before);
    await reload();
    expect(tab("Blocked").getAttribute("aria-selected")).toBe("true");
  });
});

describe("with What it can touch off", () => {
  it("reads and writes nothing, and a reload forgets the picks as before", async () => {
    labTouch.value = false;
    sessionStorage.setItem(PICK_STORAGE_KEY, JSON.stringify({ settings: { sort: "used", view: "blocks" } }));
    setItem.mockClear();
    await mount();
    expect(sortList().value).toBe("expiry");
    choose(sortList(), "newest");
    tab("Blocked").click();
    await flush();
    await mount();
    // Still remembered for the session, in memory, as round two hundred and twenty built.
    expect(sortList().value).toBe("newest");
    await reload();
    expect(sortList().value).toBe("expiry");
    expect(tab("Allowed").getAttribute("aria-selected")).toBe("true");
    expect(keyCalls(getItem)).toBe(0);
    expect(keyCalls(setItem)).toBe(0);
    nothingChanged();
  });
});
