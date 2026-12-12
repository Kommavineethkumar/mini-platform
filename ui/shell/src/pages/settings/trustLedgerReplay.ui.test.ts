// @vitest-environment happy-dom
// Replay (labs): a ledger row's rewinds open the runs they came from in Replay (CRITIQUE: "drag across ticks to open those
// runs in Replay"). Each run a tick names gets one button, newest first and at most three; pressing it only opens the
// Agent with the run, which finds its chat. The ticks still forgive, and nothing in Trust changes on the press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { LeashMeta, LeashTick, TrustLine as HostTrustLine } from "@mini/types";
import { api } from "../../api/client";
import { TrustLedger } from "./TrustLedger";
import { REPLAY_RUNS_MAX, replayRunLabel, replayRunParams, replayRuns } from "./trustLogic";
import type { TrustLine } from "../../state/trustModel";

const DAY = 86_400_000;
const NOW = Date.now();
let root: HTMLElement;
let lines: HostTrustLine[] = [];

const line = (o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: "rule:r1", ref: { store: "rule", id: "r1" }, source: "you", decision: "ask", who: { kind: "agent", name: "the agent" }, kind: "edit",
  action: "editor.write.v1", where: "~/Projects/mini-docs", whereLabel: "~/Projects/mini-docs", scope: { kind: "everywhere", label: "Everywhere" },
  risk: "medium", givenAt: NOW - 20 * DAY, expiresAt: null, endsWith: "time", revocable: "now", status: "active", ...o,
});
const leash = (ticks: LeashTick[]): LeashMeta => ({
  level: 1, since: NOW - 60_000, endsAt: null, uses: 0, rewinds: ticks.length, forgiven: ticks.filter((t) => t.forgiven).length, cleanStreak: 0, max: 3,
  because: "Because you rewound it, it asks every time again.", ticks,
});
const tick = (daysAgo: number, run?: string, forgiven = false): LeashTick => ({ at: NOW - daysAgo * DAY, forgiven, ...(run ? { run } : {}) });

beforeEach(() => {
  lines = [];
  vi.spyOn(api, "trust").mockImplementation((async () => ({ lines })) as never);
  vi.spyOn(api, "trustLinesSupported").mockImplementation(async () => true);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (openReplay: (run: string) => void, replayOn = true) => {
  act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), openReplay, replayOn }), root); });
  await flush(); await flush(); await flush();
};
const replayButtons = (rowId: string) => [...root.querySelectorAll<HTMLButtonElement>(`#${rowId} .tl-ticks button.tl-replay`)];

describe("the pure half", () => {
  const asLine = (ticks: LeashTick[], o: Partial<TrustLine> = {}) => ({ ...line({ leash: leash(ticks) }), fromHost: true, ...o }) as unknown as TrustLine;

  it("lists each run once, newest first, at most three, forgiven rewinds too, and skips ticks with no usable run", () => {
    const l = asLine([tick(5, "run_a"), tick(4, "run_b", true), tick(3, "run_a"), tick(2), tick(1, "bad run"), tick(0.5, "run_c"), tick(0.2, "run_d")]);
    expect(replayRuns(l).map((r) => r.run)).toEqual(["run_d", "run_c", "run_a"]);
    expect(REPLAY_RUNS_MAX).toBe(3);
    expect(replayRuns(asLine([tick(1, "run_b", true)])).map((r) => r.run)).toEqual(["run_b"]);
    expect(replayRuns(asLine([tick(1)]))).toEqual([]);
    expect(replayRuns(asLine([tick(1, "run_a")], { locked: { orgId: "o1", orgName: "Org" } }))).toEqual([]);
    expect(replayRuns(asLine([tick(1, "run_a")], { fromHost: false }))).toEqual([]);
  });

  it("words the buttons in sentence case and hands the Agent only the run", () => {
    expect(replayRunLabel({ at: 0 }, false)).toBe("See it in Replay");
    expect(replayRunLabel({ at: 0 }, true, () => "12 Dec")).toBe("See 12 Dec in Replay");
    expect(replayRunParams("run_a")).toEqual({ replay: { runId: "run_a", from: "ledger" } });
  });
});

describe("the ledger row", () => {
  it("one rewound run: See it in Replay opens the Agent at it, and the tick still forgives", async () => {
    const forgive = vi.spyOn(api, "forgiveLeash").mockImplementation((async () => ({ line: lines[0] })) as never);
    lines = [line({ leash: leash([tick(1, "run_a")]) })];
    const opened: string[] = [];
    await mount((run) => opened.push(run));
    const buttons = replayButtons("tl-line-rule_r1");
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(["See it in Replay"]);
    expect(buttons[0]?.title).toBe("Opens the chat in the Agent at that run. Nothing is rewound or changed.");
    await act(async () => { buttons[0]?.click(); });
    expect(opened).toEqual(["run_a"]);
    expect(forgive).not.toHaveBeenCalled();
    const t = root.querySelector<HTMLButtonElement>("#tl-line-rule_r1 button.tl-tick");
    await act(async () => { t?.click(); });
    await flush();
    expect(forgive).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(["run_a"]);
  });

  it("shows no Replay buttons while the Agent's Replay lab is off, read from its settings when not given", async () => {
    lines = [line({ leash: leash([tick(1, "run_a")]) })];
    await mount(() => {}, false);
    expect(replayButtons("tl-line-rule_r1")).toEqual([]);
    expect(root.querySelector("#tl-line-rule_r1 button.tl-tick")).not.toBeNull();
    act(() => { render(null, root); });
    vi.spyOn(api, "settings").mockImplementation((async () => ({ labsReplay: true })) as never);
    act(() => { render(h(TrustLedger, { rules: [], orgNameOf: () => undefined, reload: () => {}, toast: vi.fn(), openReplay: () => {} }), root); });
    await flush(); await flush(); await flush();
    expect(replayButtons("tl-line-rule_r1")).toHaveLength(1);
  });

  it("several runs are told apart by their day, newest first; a row whose ticks name no run has none", async () => {
    lines = [
      line({ leash: leash([tick(3, "run_a"), tick(2, "run_b", true), tick(1, "run_c")]) }),
      line({ id: "rule:r2", ref: { store: "rule", id: "r2" }, action: "notes.write.v1", leash: leash([tick(1)]) }),
    ];
    const opened: string[] = [];
    await mount((run) => opened.push(run));
    const buttons = replayButtons("tl-line-rule_r1");
    expect(buttons).toHaveLength(3);
    for (const b of buttons) expect(b.textContent?.trim()).toMatch(/^See .+ in Replay$/);
    expect(buttons.some((b) => /[—–]/.test(b.textContent ?? ""))).toBe(false);
    await act(async () => { buttons[2]?.click(); });
    expect(opened).toEqual(["run_a"]);
    expect(root.querySelector("#tl-line-rule_r2 .tl-ticks")).not.toBeNull();
    expect(replayButtons("tl-line-rule_r2")).toEqual([]);
  });
});
