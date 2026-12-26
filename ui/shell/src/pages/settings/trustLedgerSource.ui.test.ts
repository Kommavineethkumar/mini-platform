// @vitest-environment happy-dom
// Round one hundred and ninety-three: the Trust ledger's Source list (spec 6.11 "filter by source and Blocks") sits beside Sort
// and shows only the lines whose source chip reads, say, Task. It shows only when the list on screen holds two sources or more,
// and when the pick has nothing in a list it says so with Show all sources. It only narrows what is shown: nothing is struck,
// restored, granted or stored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Rule, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { SUMMARY_SAY_MS, TrustLedger } from "./TrustLedger";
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
    line(),
    line({ id: "req:t1", ref: { store: "request", id: "t1" }, source: "task", action: "mail.*", where: "*", whereLabel: "Anywhere", expiresAt: Date.now() + 5 * DAY }),
    line({ id: "req:t2", ref: { store: "request", id: "t2" }, source: "task", action: "files.*", where: "*", whereLabel: "Anywhere", expiresAt: Date.now() + 9 * DAY }),
    line({ id: "rule:b1", ref: { store: "rule", id: "b1" }, decision: "deny", kind: "delete", action: "notes.delete.v1", where: "*", whereLabel: "Anywhere" }),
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
const sourceList = () => root.querySelector<HTMLSelectElement>('select[aria-label="Source"]');
const pick = (v: string) => act(() => { const el = must(sourceList()); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); });
const options = () => [...must(sourceList()).options].map((o) => o.textContent);
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")];
const order = () => rows().map((r) => r.id);
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const tab = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === text));
const search = (q: string) => act(() => { const el = must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]')); el.value = q; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("filter the Trust ledger by source", () => {
  it("shows only the picked source's lines, says so, and goes back to all", async () => {
    await mount();
    expect(options()).toEqual(["All sources", "You (1)", "Task (2)"]);
    expect(order()).toEqual(["tl-line-req_t1", "tl-line-req_t2", "tl-line-rule_r1"]);
    pick("task");
    await flush();
    expect(must(sourceList()).value).toBe("task");
    expect(order()).toEqual(["tl-line-req_t1", "tl-line-req_t2"]);
    expect(rows().every((r) => r.querySelector(".tl-chip")?.textContent === "Task")).toBe(true);
    expect(said()).toBe("Showing 2 permissions marked Task.");
    // The Pi row belongs to no source, so it goes with a pick.
    expect(root.querySelector("li.tl-row.static")).toBeNull();
    pick("all");
    await flush();
    expect(order()).toEqual(["tl-line-req_t1", "tl-line-req_t2", "tl-line-rule_r1"]);
    expect(said()).toBe("Showing all sources.");
    expect(root.querySelector("li.tl-row.static")).not.toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("keeps the pick with a search and with the sort", async () => {
    await mount();
    pick("task");
    await flush();
    search("files");
    await flush();
    expect(order()).toEqual(["tl-line-req_t2"]);
    search("");
    await flush();
    act(() => { const el = must(root.querySelector<HTMLSelectElement>('select[aria-label="Sort"]')); el.value = "newest"; el.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    expect(order().sort()).toEqual(["tl-line-req_t1", "tl-line-req_t2"]);
  });

  it("says when the pick has nothing in a list, and Show all sources lands on the first row with the search kept", async () => {
    await mount();
    pick("task");
    await flush();
    act(() => { tab("Blocked").click(); });
    await flush();
    expect(rows()).toHaveLength(0);
    expect(options()).toEqual(["All sources", "You (1)", "Task (0)"]);
    expect(root.querySelector(".tl-elsewhere")?.textContent).toContain("Nothing under Blocked is marked Task.");
    act(() => { must(button("Show all sources")).click(); });
    await flush(); await flush();
    expect(order()).toEqual(["tl-line-rule_b1"]);
    expect(document.activeElement).toBe(rows()[0]);
    expect(said()).toBe("Showing all sources.");
    // Blocks hold one source, so with nothing picked there is no choice to show.
    expect(sourceList()).toBeNull();
  });

  it("names the search when the pick has no match for it, and the search stays once every source is back", async () => {
    await mount();
    pick("task");
    await flush();
    search("mini-docs");
    await flush();
    expect(root.querySelector(".tl-elsewhere")?.textContent).toContain("Nothing marked Task under Allowed matches “mini-docs”.");
    act(() => { must(button("Show all sources")).click(); });
    await flush(); await flush();
    expect(order()).toEqual(["tl-line-rule_r1"]);
    expect(must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]')).value).toBe("mini-docs");
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("offers no Source list when the ledger holds one source", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, action: "mail.*", where: "*", whereLabel: "Anywhere" })];
    await mount();
    expect(rows()).toHaveLength(2);
    expect(sourceList()).toBeNull();
  });

  it("works on an older host's lines built from rules", async () => {
    lines = null;
    await mount([
      { id: "r1", actorKind: "agent", actionPattern: "notes.*", where: "*", decision: "allow", source: "local", createdAt: Date.now() - DAY },
      { id: "r2", actorKind: "external", actionPattern: "mail.*", where: "*", decision: "allow", source: "local", createdAt: Date.now() - DAY },
    ]);
    expect(options()).toEqual(["All sources", "You (1)", "Guest (1)"]);
    pick("guest");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(must(rows()[0].querySelector(".tl-chip")).textContent).toBe("Guest");
  });
});

// Round two hundred and thirty-five: the words for a pick with no match for the search are heard once typing pauses, from the
// same unseen polite live region as the words for a search the other list holds; the words beside Show all sources show at once.
describe("the words for a pick with no match, while the person types", () => {
  it("are heard only once typing pauses", async () => {
    await mount();
    pick("task");
    await flush();
    const heard = () => root.querySelector(".tl-elsewhere-said")?.textContent ?? "";
    search("mini-docs");
    await flush();
    expect(root.querySelector(".tl-elsewhere")?.textContent).toContain("Nothing marked Task under Allowed matches “mini-docs”.");
    expect(heard()).toBe("");
    await flush(SUMMARY_SAY_MS + 50);
    expect(heard()).toBe("Nothing marked Task under Allowed matches “mini-docs”.");
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });
});
