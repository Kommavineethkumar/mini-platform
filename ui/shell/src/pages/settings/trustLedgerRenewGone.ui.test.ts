// @vitest-environment happy-dom
// Round two hundred and sixty-two: a renewal of a line the host no longer knows. `plan_renew` answers 404 "No such line." with
// `detail.reason: "gone"`; the ledger says plainly that the line has gone, reads its lines again so the row goes, and puts the
// keyboard where it goes after any press whose row went. A 404 with no reason is still an older host, whose words are kept and
// which reads nothing again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { HostError, api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import { RENEW_GONE, RENEW_MISSING } from "./trustLogic";

const DAY = 86_400_000;
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let read: ReturnType<typeof vi.fn>;
let renewPreview: ReturnType<typeof vi.fn>;
let renew: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const soon = (id: string, inMs: number): HostTrustLine => line(id, { expiresAt: Date.now() + inMs, status: "expiring" });
const gone = () => new HostError(404, { code: "not_found" as never, message: "No such line.", detail: { reason: "gone" } });
const older = () => new HostError(404, { code: "not_found" as never, message: "No such line." });

beforeEach(() => {
  forgetLedgerPicks();
  lines = [];
  read = vi.fn(async () => ({ lines }));
  vi.spyOn(api, "trust").mockImplementation(read as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  renewPreview = vi.fn(async (id: string) => ({ sentence: `Renew ${id}`, needsConfirm: false, expiresAt: Date.now() + 30 * DAY, risk: "medium", kind: "edit" }));
  renew = vi.fn(async () => { throw new Error("never"); });
  vi.spyOn(api, "previewRenewTrust").mockImplementation(renewPreview as never);
  vi.spyOn(api, "renewTrust").mockImplementation(renew as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async () => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn: false }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const soonButton = () => must(root.querySelector<HTMLButtonElement>(".tl-renew-soon"));
const rowOf = (id: string) => document.getElementById(`tl-line-${id}`);
const alertText = () => [...root.querySelectorAll('[role="alert"]')].map((x) => x.textContent).join(" ");
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const press = async (el: HTMLElement) => { await act(async () => { el.click(); await Promise.resolve(); }); await flush(); await flush(); };

describe("renewing a line that has gone", () => {
  it("says so when the preview is refused, reads the ledger again and lets the row go", async () => {
    lines = [soon("rule:n1", 2 * DAY), line("rule:m1", { action: "mail.*" })];
    await mount();
    const reads = read.mock.calls.length;
    renewPreview.mockImplementationOnce(async () => { lines = lines.filter((l) => l.id !== "rule:n1"); throw gone(); });
    await press(soonButton());
    expect(renewPreview).toHaveBeenCalledWith("rule:n1");
    expect(alertText()).toContain(RENEW_GONE);
    expect(alertText()).not.toContain(RENEW_MISSING);
    expect(read.mock.calls.length).toBeGreaterThan(reads);
    expect(rowOf("rule_n1")).toBeNull();
    expect(root.querySelector(".tl-renew-line")).toBeNull();
    // The person's own press: not said again as a change made elsewhere.
    expect(said()).not.toContain("No longer in the ledger");
    // The keyboard lands on the row beside it, never the page.
    expect(document.activeElement).toBe(rowOf("rule_m1"));
    expect(renew).not.toHaveBeenCalled();
  });

  it("says so when the renewal itself is refused, closes the renewal and lets the row go", async () => {
    lines = [soon("rule:n1", 2 * DAY), line("rule:m1", { action: "mail.*" })];
    await mount();
    await press(soonButton());
    const renewLine = must(root.querySelector<HTMLElement>(".tl-renew-line"));
    renew.mockImplementationOnce(async () => { lines = lines.filter((l) => l.id !== "rule:n1"); throw gone(); });
    await press(must([...renewLine.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === "Renew for 30 days")));
    expect(renew).toHaveBeenCalledWith("rule:n1", {});
    expect(alertText()).toContain(RENEW_GONE);
    expect(rowOf("rule_n1")).toBeNull();
    expect(root.querySelector(".tl-renew-line")).toBeNull();
    expect(said()).not.toContain("No longer in the ledger");
    expect(document.activeElement).toBe(rowOf("rule_m1"));
  });

  it("still reads a 404 with no reason as an older host: its words, the row kept and nothing read again", async () => {
    lines = [soon("rule:n1", 2 * DAY), line("rule:m1", { action: "mail.*" })];
    await mount();
    const reads = read.mock.calls.length;
    renewPreview.mockImplementationOnce(async () => { throw older(); });
    await press(soonButton());
    expect(alertText()).toContain(RENEW_MISSING);
    expect(alertText()).not.toContain(RENEW_GONE);
    expect(read.mock.calls.length).toBe(reads);
    expect(rowOf("rule_n1")).not.toBeNull();
    expect(document.activeElement).toBe(soonButton());
  });
});
