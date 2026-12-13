// @vitest-environment happy-dom
// Round one hundred and eighty-seven: a search in the Trust ledger that finds nothing in the list on screen says what the other
// list holds for it ("Nothing under Yeses matches “notes”. 2 blocks do.") with one press to that list, which lands the keyboard
// on its first row; when neither list has a match it offers Clear search, which puts the keyboard back in the search field.
// It only changes what is shown: nothing is struck, restored or stored.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";

const DAY = 86_400_000;
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});

beforeEach(() => {
  lines = [
    line(),
    line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, decision: "deny", kind: "delete", action: "notes.delete.v1", where: "*", whereLabel: "Anywhere" }),
    line({ id: "rule:r3", ref: { store: "rule", id: "r3" }, decision: "ask", kind: "share", action: "notes.share.v1", where: "*", whereLabel: "Anywhere" }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(); restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async () => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn() }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const search = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search the ledger"]'));
const typeSearch = (v: string) => act(() => { const el = search(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const note = () => root.querySelector<HTMLElement>(".tl-elsewhere");
const button = (t: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === t);
const tab = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === label);
const rows = () => [...root.querySelectorAll<HTMLElement>("li.tl-row:not(.static)")].map((r) => r.querySelector(".tl-sentence")?.textContent ?? "");
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";

describe("a search that finds nothing in the list on screen", () => {
  it("says the blocks it finds, and Show blocks lands on the first of them", async () => {
    await mount();
    typeSearch("notes");
    await flush();
    expect(rows()).toEqual([]);
    expect(must(note()).getAttribute("role")).toBe("status");
    expect(must(note()).textContent).toContain("Nothing under Yeses matches “notes”. 2 blocks do.");
    expect(root.textContent).not.toContain("Nothing matches.");
    act(() => { must(button("Show blocks")).click(); });
    await flush();
    expect(tab("Blocks")?.getAttribute("aria-selected")).toBe("true");
    expect(search().value).toBe("notes");
    expect(rows()).toHaveLength(2);
    expect(rows().every((s) => /notes/i.test(s))).toBe(true);
    expect(note()).toBeNull();
    expect(said()).toBe("Showing 2 blocks that match “notes”.");
    expect(document.activeElement).toBe(root.querySelector("li.tl-row:not(.static)"));
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("says the yes it finds from Blocks, and Show yeses lands on it", async () => {
    await mount();
    act(() => { must(tab("Blocks")).click(); });
    await flush();
    typeSearch("mini-docs");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Blocks matches “mini-docs”. 1 yes does.");
    act(() => { must(button("Show yeses")).click(); });
    await flush();
    expect(tab("Yeses")?.getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(1);
    expect(said()).toBe("Showing 1 yes that matches “mini-docs”.");
    expect(document.activeElement?.id).toBe("tl-line-rule_r1");
  });

  it("offers Clear search when neither list has a match, and puts the keyboard back in the search field", async () => {
    await mount();
    typeSearch("northwind");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Yeses or Blocks matches “northwind”.");
    expect(button("Show blocks")).toBeUndefined();
    act(() => { must(button("Clear search")).click(); });
    await flush();
    expect(search().value).toBe("");
    expect(tab("Yeses")?.getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(1);
    expect(said()).toBe("Search cleared.");
    expect(document.activeElement).toBe(search());
  });

  it("shows nothing new while the list on screen has a match, or with no search", async () => {
    await mount();
    expect(note()).toBeNull();
    typeSearch("mini");
    await flush();
    expect(rows()).toHaveLength(1);
    expect(note()).toBeNull();
    typeSearch("   ");
    await flush();
    expect(note()).toBeNull();
  });

  it("keeps the empty Yeses words for a ledger with no yeses and no search", async () => {
    lines = lines.filter((l) => l.decision !== "allow");
    await mount();
    expect(note()).toBeNull();
    expect(root.textContent).toContain("No lasting yeses");
    typeSearch("notes");
    await flush();
    expect(must(note()).textContent).toContain("Nothing under Yeses matches “notes”. 2 blocks do.");
  });
});
