// @vitest-environment happy-dom
// Replay's note after a rewind ("A lasting yes now asks every time again") opens the Trust ledger at that line. A yes a
// rewind took back to asking every time is listed under Yeses (`isYesLine`), so the link must show it there, opened and
// focused, and say that the rewind took it back with the line's own because. Links to other lines read as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { LeashMeta, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";

const DAY = 86_400_000;
const BECAUSE = "Because you rewound it on 12 Dec, it asks every time again.";
let root: HTMLElement;
let lines: HostTrustLine[] = [];

const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: Date.now() - 20 * DAY, expiresAt: Date.now() + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const shortenedLeash = (o: Partial<LeashMeta> = {}): LeashMeta => ({
  level: 1, since: Date.now() - 60_000, endsAt: null, uses: 0, rewinds: 1, forgiven: 0, cleanStreak: 0, max: 3, because: BECAUSE,
  ticks: [{ at: Date.now() - 60_000, forgiven: false, run: "r2" }], ...o,
});

beforeEach(() => {
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mountAt = async (focusLine: string) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), focusLine }), root); });
  await flush(); await flush(); await flush();
};
const said = () => root.querySelector('[role="status"].tl-said')?.textContent ?? "";
const pressed = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === label)?.getAttribute("aria-selected");

describe("Replay's note opens the yes a rewind shortened", () => {
  it("shows a shortened line under Allowed, opened and focused, and says the rewind took it back", async () => {
    lines = [line(), line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, decision: "ask", expiresAt: null, leash: shortenedLeash() })];
    await mountAt("rule:r2");
    const row = root.querySelector<HTMLElement>("#tl-line-rule_r2");
    if (!row) throw new Error("Expected the shortened line's row");
    expect(row.classList.contains("lit")).toBe(true);
    expect(row.classList.contains("shortened")).toBe(true);
    expect(document.activeElement).toBe(row);
    expect(pressed("Allowed")).toBe("true");
    expect(said()).toMatch(/^Your rewind took this permission back: /);
    expect(said()).toContain(BECAUSE);
    expect(said()).not.toMatch(/stopped it|[—–]/);
  });

  it("a task yes a rewind struck says the same, and a line shortened by its end says it asks again", async () => {
    lines = [line({ id: "req:t1", ref: { store: "request", id: "t1" } as never, status: "revoked", leash: shortenedLeash({ level: 3 }) })];
    await mountAt("req:t1");
    expect(said()).toMatch(/^Your rewind took this permission back: /);

    act(() => { render(null, root); });
    const ended = "Ended 10 Dec. It asks every time again.";
    lines = [line({ id: "rule:r4", ref: { store: "rule", id: "r4" }, decision: "ask", expiresAt: null, leash: shortenedLeash({ because: ended, rewinds: 0, ticks: undefined }) })];
    await mountAt("rule:r4");
    expect(said()).toMatch(/^This permission asks every time again now: .+\. Ended 10 Dec\. It asks every time again\.$/);
    expect(pressed("Allowed")).toBe("true");
  });

  it("links to other lines read as before", async () => {
    lines = [line(), line({ id: "rule:r3", ref: { store: "rule", id: "r3" }, decision: "deny", action: "notes.delete.v1" })];
    await mountAt("rule:r1");
    expect(said()).toMatch(/^This is the permission that allowed it: /);
    act(() => { render(null, root); });
    await mountAt("rule:r3");
    expect(said()).toMatch(/^This is the rule that stopped it: /);
  });
});
