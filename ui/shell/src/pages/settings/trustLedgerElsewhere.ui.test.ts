// @vitest-environment happy-dom
// Round two hundred and forty-one: a change made elsewhere while the Trust ledger is open (a yes on a card in another pane, a
// revoke on the Library's map, a task that ended, a strike in another window) reaches the ledger as the host's word that its
// lines changed (`rulesTick`). The status line says what changed, and when the change takes the control that held the keyboard,
// the keyboard lands on what that row shows now, else a row beside it, never the page. The person's own presses keep their words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { rulesTick } from "../../state";
import { TrustLedger } from "./TrustLedger";
import type { LedgerApp } from "./trustForApp";
import { forgetLedgerPicks } from "./trustPick";

const DAY = 86_400_000;
const NOTES: LedgerApp = { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.create.v1" }, { id: "notes.delete.v1" }] };
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revoke: ReturnType<typeof vi.fn>;
let restore: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 2 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const struck = (l: HostTrustLine): HostTrustLine => ({ ...l, status: "revoked", revokedAt: Date.now() });

beforeEach(() => {
  forgetLedgerPicks();
  lines = [
    line("req:t1", { ref: { store: "request", id: "t1" }, source: "task", action: "files.*", expiresAt: Date.now() + 5 * DAY }),
    line("rule:n1", { expiresAt: Date.now() + 9 * DAY }),
    line("rule:m1", { action: "mail.*", expiresAt: Date.now() + 12 * DAY }),
  ];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  revoke = vi.fn(async () => { lines = lines.map((l) => (l.id === "rule:n1" ? struck(l) : l)); return {}; });
  restore = vi.fn();
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  vi.spyOn(api, "restoreTrust").mockImplementation(restore as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (forApp?: LedgerApp) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false, forApp }), root); });
  await flush(); await flush();
};
/** The host says the ledger changed (`trust.changed` bumps `rulesTick`), and the ledger reads its lines again. */
const changedElsewhere = async (next: HostTrustLine[]) => {
  lines = next;
  await act(async () => { rulesTick.value++; });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const row = (id: string) => must(document.getElementById(`tl-line-${id}`));
const rowButton = (id: string, cls: string) => must(row(id).querySelector<HTMLButtonElement>(cls));
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const focusedRow = () => (document.activeElement as HTMLElement | null)?.closest("li.tl-row")?.id;

describe("a change made elsewhere while the Trust ledger is open", () => {
  it("says a yes struck elsewhere, and keeps the keyboard on its row: on Restore where Strike was", async () => {
    await mount();
    rowButton("rule_n1", ".tl-strike").focus();
    await changedElsewhere(lines.map((l) => (l.id === "rule:n1" ? struck(l) : l)));
    expect(said()).toBe("Removed elsewhere: Let the agent do anything in Notes.");
    expect(document.activeElement).toBe(rowButton("rule_n1", ".tl-restore"));
    expect(revoke).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();
  });

  it("puts the keyboard on the next row shown when the line it was on leaves the ledger", async () => {
    await mount();
    expect([...root.querySelectorAll("li.tl-row:not(.static)")].map((r) => r.id)).toEqual(["tl-line-req_t1", "tl-line-rule_n1", "tl-line-rule_m1"]);
    rowButton("req_t1", ".tl-strike").focus();
    await changedElsewhere(lines.filter((l) => l.id !== "req:t1"));
    expect(said()).toBe("No longer in the list: Let the agent do anything in Files.");
    // The row itself, as after the ledger's own presses when their row has gone.
    expect(document.activeElement).toBe(row("rule_n1"));
  });

  it("puts the keyboard on the row before when the last row leaves, and on the search field when none is left", async () => {
    await mount();
    rowButton("rule_m1", ".tl-strike").focus();
    await changedElsewhere(lines.filter((l) => l.id !== "rule:m1"));
    expect(focusedRow()).toBe("tl-line-rule_n1");
    await changedElsewhere([]);
    expect(document.activeElement).toBe(root.querySelector('input[aria-label="Search permissions"]'));
    expect(said()).toBe("No longer in the list: Let the agent do anything in Files. No longer in the list: Let the agent do anything in Notes.");
  });

  it("keeps the keyboard on a row's menu when its line is struck elsewhere", async () => {
    await mount();
    const menu = rowButton("rule_n1", 'button[aria-label^="More for: "]');
    menu.focus();
    await changedElsewhere(lines.map((l) => (l.id === "rule:n1" ? struck(l) : l)));
    expect(focusedRow()).toBe("tl-line-rule_n1");
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe("More for: Let the agent do anything in Notes");
  });

  it("says a new yes and leaves the keyboard where it is", async () => {
    await mount();
    const search = must(root.querySelector<HTMLInputElement>('input[aria-label="Search permissions"]'));
    search.focus();
    await changedElsewhere([...lines, line("req:t2", { ref: { store: "request", id: "t2" }, source: "task", action: "canvas.*" })]);
    expect(said()).toBe("Added elsewhere: Let the agent do anything in Canvas.");
    expect(document.activeElement).toBe(search);
    expect(row("req_t2")).toBeTruthy();
  });

  it("counts many changes by kind", async () => {
    await mount();
    await changedElsewhere([
      struck(must(lines[1])), line("rule:a", { action: "canvas.*" }), line("rule:b", { action: "photos.*" }),
    ]);
    expect(said()).toBe("5 permissions changed while this list was open: 2 added, 1 removed, 2 gone from the list.");
  });

  it("keeps the person's own words for their own strike, and says nothing more when the host's word follows", async () => {
    await mount();
    rowButton("rule_n1", ".tl-strike").click();
    await flush(); await flush();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(said()).toBe("Removed: Let the agent do anything in Notes. It will ask next time.");
    await changedElsewhere(lines);
    expect(said()).toBe("Removed: Let the agent do anything in Notes. It will ask next time.");
    expect(document.activeElement).toBe(rowButton("rule_n1", ".tl-restore"));
  });

  it("says nothing of what changed while it was shut, when it opens on a read kept from before", async () => {
    await mount();
    act(() => { render(null, root); });
    lines = lines.map((l) => (l.id === "rule:m1" ? struck(l) : l));
    await mount();
    expect(said()).toBe("");
    expect(row("rule_m1").querySelector(".tl-restore")).toBeTruthy();
  });

  it("in a pane's sheet says only what changed for its app", async () => {
    await mount(NOTES);
    await changedElsewhere(lines.map((l) => (l.id === "rule:m1" ? struck(l) : l)));
    expect(said()).toBe("");
    await changedElsewhere(lines.map((l) => (l.id === "rule:n1" ? struck(l) : l)));
    expect(said()).toBe("Removed elsewhere: Let the agent do anything in Notes.");
  });
});
