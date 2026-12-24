// @vitest-environment happy-dom
// Round two hundred and seventy-four: a keyboard and screen-reader pass over the Trust ledger. Each row's control is named by what
// it does and the line it does it to ("Strike: Let the agent …"), its words shown unchanged; the same result said twice is heard
// twice; a refused Disconnect is said once, by its dialog; and Settings search and the command bar find the ledger's controls by
// their words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { LeashMeta, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { scoreItem } from "../../state/rank";
import { settingsSectionItems } from "../../frame/Palette";
import { TrustLedger } from "./TrustLedger";
import { forgetLedgerPicks } from "./trustPick";
import { SECTION_KEYWORDS, ROW_IDS, searchSettings } from "./search";
import { rowControlLabel } from "./trustLogic";

const download = vi.hoisted(() => vi.fn());
vi.mock("../onboarding/Recovery", async (orig) => ({ ...(await orig<typeof import("../onboarding/Recovery")>()), downloadText: download }));

const DAY = 86_400_000;
const NOW = Date.now();
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let revokeAgent: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;

const line = (id: string, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id, ref: { store: "rule", id: id.split(":")[1] ?? id }, source: "you", decision: "allow", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "notes.*", where: "*", whereLabel: "Anywhere", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: NOW - 20 * DAY, expiresAt: NOW + 20 * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
});
const leash = (at: number, run?: string): LeashMeta => ({
  level: 1, since: NOW - 60_000, endsAt: null, uses: 0, rewinds: 1, forgiven: 0, cleanStreak: 0, max: 3,
  because: "Because you rewound it, it asks every time again.", ticks: [{ at, forgiven: false, ...(run ? { run } : {}) }],
});
/** One line of every kind whose row has its own button. */
const everyKind = (): HostTrustLine[] => [
  line("rule:a", { action: "notes.*" }),
  line("rule:b", { action: "calendar.*", status: "revoked", revokedAt: NOW - DAY }),
  line("rule:c", { action: "files.*", status: "ended", endedAt: NOW - DAY, expiresAt: NOW - DAY }),
  line("rule:d", { action: "web.*", expiresAt: null, endsWith: undefined, legacy: true }),
  line("rule:e", { action: "mail.*", decision: "ask", expiresAt: null, leash: leash(NOW - DAY, "run_1") }),
  line("harness:ag1:1", { ref: { store: "harness", id: "ag1:1" }, source: "harness", who: { kind: "harness", name: "Claude Code", harness: "claude" }, action: "editor.*" }),
  line("vouch:req_1", { ref: { store: "vouch", id: "req_1" }, source: "vouch", kind: "send", action: "mail.send.v1", where: "claims.example", whereLabel: "claims.example",
    scope: { kind: "once", label: "This send only" }, risk: "high", vouch: { from: ["harbourferries.example"], to: "claims.example", count: 1, of: 2 } }),
  line("agent:ag_1", { ref: { store: "agent", id: "ag_1" }, source: "guest", who: { kind: "external", name: "Cursor", id: "ag_1" }, kind: "connect", action: "connect",
    expiresAt: null, endsWith: "disconnect" }),
];

beforeEach(() => {
  forgetLedgerPicks();
  lines = [];
  download.mockReset();
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  vi.spyOn(api, "trustExport").mockImplementation((async () => null) as never);
  revokeAgent = vi.fn(async () => ({}));
  vi.spyOn(api, "revokeAgent").mockImplementation(revokeAgent as never);
  revoke = vi.fn(async () => ({}));
  vi.spyOn(api, "revokeTrust").mockImplementation(revoke as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); forgetLedgerPicks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (replayOn = false) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), replayOn }), root); });
  await flush(); await flush();
};
const must = <T,>(el: T | null | undefined): T => { if (!el) throw new Error("Expected the element"); return el; };
const rowOf = (id: string) => must(document.getElementById(`tl-line-${id}`));
const sentenceOf = (id: string) => rowOf(id).querySelector(".tl-sentence")?.textContent ?? "";
/** A control's accessible name as a screen reader computes it here: its aria-label, else its words. */
const nameOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
/** A press as a browser makes it: the control takes the keyboard, then is clicked (happy-dom moves no focus on a click). */
const press = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).focus(); must(el).click(); await Promise.resolve(); }); await flush(); await flush(); };
const status = () => must(root.querySelector('[role="status"].tl-said'));
const alerts = () => [...document.querySelectorAll('[role="alert"]')];

describe("each row's controls name the line they act on", () => {
  it("names Strike, Restore, Renew, Keep, Forget, Disconnect, Forgive and Replay by their line, with their words unchanged", async () => {
    lines = everyKind();
    await mount(true);
    const cases: [string, string, string][] = [
      ["rule_a", ".tl-strike", "Remove"],
      ["rule_b", ".tl-restore", "Restore"],
      ["rule_c", ".tl-renew-btn", "Renew"],
      ["rule_d", ".tl-keep", "Keep 30 days"],
      ["rule_d", ".tl-strike", "Remove"],
      ["harness_ag1_1", ".tl-strike", "Remove"],
      ["vouch_req_1", ".tl-forget", "Forget"],
    ];
    for (const [id, sel, words] of cases) {
      const b = must(rowOf(id).querySelector<HTMLElement>(sel));
      expect(b.textContent?.trim()).toBe(words);
      expect(nameOf(b)).toBe(`${words}: ${sentenceOf(id)}`);
    }
    const disconnect = must([...rowOf("agent_ag_1").querySelectorAll("button")].find((b) => b.textContent?.trim() === "Disconnect"));
    expect(nameOf(disconnect)).toBe(`Disconnect: ${sentenceOf("agent_ag_1")}`);
    const tick = must(rowOf("rule_e").querySelector<HTMLElement>("button.tl-tick"));
    expect(nameOf(tick)).toMatch(/^Forgive the rewind on .+: /);
    expect(nameOf(tick).endsWith(`: ${sentenceOf("rule_e")}`)).toBe(true);
    expect(rowOf("rule_e").querySelector('[role="group"].tl-ticks')?.getAttribute("aria-label")).toBe(`Rewinds: ${sentenceOf("rule_e")}`);
    const replay = must(rowOf("rule_e").querySelector<HTMLElement>(".tl-replay"));
    expect(replay.textContent?.trim()).toBe("See it in Replay");
    expect(nameOf(replay)).toBe(`See it in Replay: ${sentenceOf("rule_e")}`);
  });

  it("gives no two controls the same name, and shows no id or codename as one", async () => {
    lines = [...everyKind(), line("rule:z", { action: "notes.create.v1" })];
    await mount(true);
    const names = [...root.querySelectorAll<HTMLElement>("button, input, select")].map(nameOf);
    const twice = names.filter((n, i) => names.indexOf(n) !== i);
    expect(twice).toEqual([]);
    for (const n of names) {
      expect(n).not.toMatch(/rule:|harness:|vouch:|agent:ag_|req_|tl-line/);
      expect(n.trim()).not.toBe("");
    }
  });

  it("describes an open renewal and the ways to end an agent by the line they are for", async () => {
    lines = [line("rule:c", { action: "files.*", status: "ended", endedAt: NOW - DAY, expiresAt: NOW - DAY }),
      line("harness:ag1:1", { ref: { store: "harness", id: "ag1:1" }, source: "harness", who: { kind: "harness", name: "Claude Code", harness: "claude" }, action: "editor.*" })];
    vi.spyOn(api, "previewRenewTrust").mockImplementation((async () => ({ sentence: "x", needsConfirm: false, expiresAt: NOW + 30 * DAY, risk: "medium", kind: "edit" })) as never);
    await mount();
    await press(rowOf("rule_c").querySelector<HTMLElement>(".tl-renew-btn"));
    const renewing = must(root.querySelector('[role="group"].tl-renew-line'));
    expect(renewing.getAttribute("aria-label")).toBe("Renew this permission");
    expect(document.getElementById(must(renewing.getAttribute("aria-describedby")))?.textContent).toBe(sentenceOf("rule_c"));
    await press(rowOf("harness_ag1_1").querySelector<HTMLElement>(".tl-strike"));
    const ends = must(root.querySelector('[role="group"].tl-end'));
    expect(ends.getAttribute("aria-label")).toBe("End the agent");
    expect(document.getElementById(must(ends.getAttribute("aria-describedby")))?.textContent).toBe(sentenceOf("harness_ag1_1"));
  });

  it("builds the name from the words shown, then the line", () => {
    expect(rowControlLabel("Remove", { sentence: "Let the agent do anything in Notes" })).toBe("Remove: Let the agent do anything in Notes");
  });
});

describe("the status line says each result once, and again when it happens again", () => {
  it("says a second Export with the same words afresh", async () => {
    lines = [line("rule:a")];
    await mount();
    const exportAs = async (what: string) => {
      await press(must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Export this list")));
      await press(must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === what)));
    };
    await exportAs("As CSV");
    const first = must(status().firstElementChild);
    expect(status().textContent).toBe("Exported 1 permission. Inputs and previews are never in the file.");
    expect(document.activeElement?.textContent?.trim()).toBe("Export this list");
    await exportAs("As CSV");
    const second = must(status().firstElementChild);
    expect(status().textContent).toBe("Exported 1 permission. Inputs and previews are never in the file.");
    // A new node in the live region: a screen reader hears it again, where the same text left in place is not heard.
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("leaves the line empty, and so hidden, when nothing is said", async () => {
    lines = [line("rule:a")];
    await mount();
    expect(status().childNodes.length).toBe(0);
  });

  it("says a strike once, and puts the keyboard on the line's Restore, named by its line", async () => {
    lines = [line("rule:a")];
    revoke.mockImplementation(async () => { lines = [line("rule:a", { status: "revoked", revokedAt: Date.now() })]; return {}; });
    await mount();
    await press(rowOf("rule_a").querySelector<HTMLElement>(".tl-strike"));
    expect(status().textContent).toBe(`Removed: ${sentenceOf("rule_a")}. It will ask next time.`);
    expect(document.activeElement).toBe(rowOf("rule_a").querySelector(".tl-restore"));
    expect(nameOf(must(document.activeElement))).toBe(`Restore: ${sentenceOf("rule_a")}`);
    expect(alerts()).toEqual([]);
  });
});

describe("a refused Disconnect", () => {
  it("is said once, by its dialog, and not again by the ledger behind it or once the dialog closes", async () => {
    lines = [line("agent:ag_1", { ref: { store: "agent", id: "ag_1" }, source: "guest", who: { kind: "external", name: "Cursor", id: "ag_1" }, kind: "connect", action: "connect", expiresAt: null, endsWith: "disconnect" })];
    revokeAgent.mockImplementationOnce(async () => { throw new Error("The host said no."); });
    await mount();
    const rowButton = must([...rowOf("agent_ag_1").querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Disconnect"));
    await press(rowButton);
    const dialog = must(document.querySelector('[role="dialog"]'));
    await press(must([...dialog.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Disconnect")));
    expect(alerts().map((a) => a.textContent)).toEqual(["The host said no."]);
    expect(dialog.contains(alerts()[0] ?? null)).toBe(true);
    await press(must([...dialog.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Cancel")));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(alerts()).toEqual([]);
    expect(document.activeElement).toBe(rowButton);
  });

  it("does not show an earlier press's refusal in the dialog", async () => {
    lines = [line("rule:a"), line("agent:ag_1", { ref: { store: "agent", id: "ag_1" }, source: "guest", who: { kind: "external", name: "Cursor", id: "ag_1" }, kind: "connect", action: "connect", expiresAt: null, endsWith: "disconnect" })];
    revoke.mockImplementationOnce(async () => { throw new Error("The strike was refused."); });
    await mount();
    await press(rowOf("rule_a").querySelector<HTMLElement>(".tl-strike"));
    expect(alerts().map((a) => a.textContent)).toEqual(["The strike was refused."]);
    expect(document.activeElement).toBe(rowOf("rule_a").querySelector(".tl-strike"));
    await press([...rowOf("agent_ag_1").querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Disconnect"));
    expect(must(document.querySelector('[role="dialog"]')).textContent).not.toContain("The strike was refused.");
    expect(alerts()).toEqual([]);
  });
});

describe("the ledger's controls are found by their words", () => {
  const sections = Object.keys(SECTION_KEYWORDS).map((v) => ({ value: v, label: v, icon: "shield" }));
  it.each(["Trust ledger", "Strike a yes", "Restore a yes", "Renew a yes", "Keep 30 days", "Give them 30 days", "Forgive a rewind", "Export lines", "Add a line", "Blocks", "Export this list", "Add a permission", "Blocked"])(
    "Settings search opens Agent and access at the ledger for “%s”", (q) => {
      const top = must(searchSettings(sections, q)[0]);
      expect(top.value).toBe("agent");
      expect(top.row).toBe("trust");
      expect(ROW_IDS.agent?.[q.toLowerCase()]).toBe("trust");
    });

  it.each(["Trust ledger", "Strike a yes", "Restore a yes", "Renew a yes"])("the command bar offers Agent › Access for “%s”", (q) => {
    const best = settingsSectionItems({} as never).map((i) => ({ i, s: scoreItem(i, q) })).sort((a, b) => b.s - a.s)[0];
    expect(best?.s).toBeGreaterThan(0);
    expect(best?.i.title).toBe("Settings · Agent › Access");
  });
});
