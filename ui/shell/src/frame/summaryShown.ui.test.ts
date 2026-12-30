// @vitest-environment happy-dom
// Round two hundred and twenty-seven: the shell's lines that name a waiting or answered request by its summary show a card or
// routing number masked (state/summaryShown.ts): the island card's "Needs you" line, the Tide island's title when several wait
// and its Allowed and Declined toasts, the Agent attention's Declined toast, and Activity's lines for requests, in text,
// titles and accessible names. The decision sent is the same: the request is still decided by its id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActivityEvent, ApprovalRequest } from "@mini/types";
import type { PresentedActivity } from "@mini/sdk/island";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../state/store")>();
  return { ...mod, refreshRequests: async () => undefined, requestAnswered: async () => undefined };
});
const decide = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../api/client", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../api/client")>();
  (mod.api as { decide: unknown }).decide = decide;
  return mod;
});

import { api } from "../api/client";
import { labTide } from "../state/labSignals";
import { dismissedRequests, islandEntries, islandOpen, pendingRequests, reviewRequestId, toasts } from "../state/store";
import { presenter } from "../state/islandWire";
import { activityNow, activityState, buildPresented } from "../state/islandActivities";
import { cardKey, type ApprovalCard } from "../state/trustModel";
import { denyRequest } from "../state/agentAttention";
import { ActivityPage } from "../pages/activity";
import type { PageProps } from "../pages/common/shell";
import { IslandCard } from "./Island";
import { islandDecide } from "./tideIsland";
import { REQUESTS_KEY, stopTideGuard, tideAnswerItems } from "./voice/tideIslandApp";

const FULL = ["4242 4242", "4242.4242", "4242/4242", "4242-4242", "4242424242424242", "021000021"];
const noDigits = (text: string, what: string) => { for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full); };
const everything = (el: ParentNode) => [el.textContent ?? "", ...[...el.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");

const SUMMARY = "Pay card 4242.4242.4242.4242 for the ferry";
const SHOWN = "Pay card •••• 4242 for the ferry";
const card = (): ApprovalCard => ({
  v: 1, kind: "edit", risk: "low", riskClass: "write_local", title: "Edit the note Q3 plan",
  who: { kind: "agent", name: "Agent" },
  what: { text: "Edit 3 lines in Q3 plan", source: "mini" },
  where: { text: "Notes · Finance notebook", source: "mini" },
  cost: { text: "Free", source: "mini" },
  undo: { text: "Rewind restores it", state: "undoable", source: "mini" },
  offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once" }],
  flags: [], routedTo: "user", expiresAt: Date.now() + 600_000,
});
const ask = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, appId: "dev.mini.notes", summary: SUMMARY,
  detail: { card: card() }, risk: "low", status: "pending", limits: null, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "user", ...over,
} as ApprovalRequest);

let root: HTMLElement;
beforeEach(() => {
  presenter.value = "builtin";
  toasts.value = [];
  dismissedRequests.value = new Set();
  reviewRequestId.value = null;
  pendingRequests.value = [ask("a")];
  decide.mockClear();
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  stopTideGuard();
  islandOpen.value = false;
  labTide.value = false;
  pendingRequests.value = [];
  toasts.value = [];
  vi.restoreAllMocks();
});

describe("the island and the Tide", () => {
  it("the island card's Needs you line and the island's own entry are masked, with the lab off and on", () => {
    for (const on of [false, true]) {
      labTide.value = on;
      act(() => { islandOpen.value = true; render(h(IslandCard, {}), root); });
      const row = root.querySelector(".isl-need");
      expect(row?.textContent, `tide ${on}`).toContain(SHOWN);
      noDigits(everything(root), `island card, tide ${on}`);
      act(() => { render(null, root); });
    }
    expect(islandEntries.value.find((e) => e.appId === "core.requests")?.text).toBe(SHOWN);
    expect(pendingRequests.value[0]?.summary).toBe(SUMMARY);
  });

  it("the Tide island's title names the request that waited longest masked when several wait", () => {
    labTide.value = true;
    const t = Date.now();
    pendingRequests.value = [ask("new", { createdAt: t, summary: "Edit the note new" }), ask("old", { createdAt: t - 60_000 })];
    const items: PresentedActivity[] = tideAnswerItems(buildPresented(activityState.value, islandEntries.value, () => "Mini", activityNow.value));
    const e = items.find((a) => a.key === REQUESTS_KEY);
    expect(e?.title).toBe(SHOWN);
    noDigits(JSON.stringify(items), "island app");
  });

  it("the island's Allowed and Declined toasts are masked, and the request is decided by its id", async () => {
    labTide.value = true;
    const key = cardKey(card());
    expect(await islandDecide("a", key, "deny")).toBe(true);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "deny"]);
    expect(toasts.value.map((x) => x.text)).toContain(`Declined: ${SHOWN}`);
    pendingRequests.value = [ask("a")];
    expect(await islandDecide("a", key, "allow_once")).toBe(true);
    expect(toasts.value.map((x) => x.text)).toContain(`Allowed once: ${SHOWN}`);
    noDigits(toasts.value.map((x) => x.text).join("\n"), "toasts");
  });
});

describe("the Agent attention", () => {
  it("masks the Declined toast and declines the request by its id", async () => {
    expect(await denyRequest("a")).toBe(true);
    expect((decide.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(["a", "deny"]);
    expect(toasts.value.map((x) => x.text)).toEqual([`Declined: ${SHOWN}`]);
  });
});

describe("Activity", () => {
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const ev = (id: string, kind: string, summary: string): ActivityEvent => ({ id, at: Date.now() - 60_000, actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, kind, summary, result: "ok", detail: {} });

  it("masks a request's line in the list, its title and the sheet's heading; another event's line is as the log holds it", async () => {
    vi.spyOn(api, "activity").mockResolvedValue([ev("1", "request.created", SUMMARY), ev("2", "request.decided", "Allowed: routing 021000021 for payroll"), ev("3", "action.invoke", "Listed 3 notes")]);
    vi.spyOn(api, "activityStats").mockResolvedValue({ days: [], totals: {} });
    vi.spyOn(api, "agents").mockResolvedValue([]);
    const props = { navigate: vi.fn(), openApp: () => {}, toast: () => {}, params: {} } as unknown as PageProps;
    act(() => { render(h(ActivityPage, props), root); });
    for (let i = 0; i < 6; i++) await flush();
    const rows = [...root.querySelectorAll<HTMLElement>("tbody tr")];
    expect(rows.map((r) => r.textContent ?? "").join("\n")).toContain(SHOWN);
    expect(rows.map((r) => r.textContent ?? "").join("\n")).toContain("Allowed: routing •••••• 021 for payroll");
    expect(rows.map((r) => r.textContent ?? "").join("\n")).toContain("Listed 3 notes");
    noDigits(everything(root), "activity list");
    const first = rows.find((r) => r.textContent?.includes(SHOWN));
    await act(async () => { first?.click(); });
    for (let i = 0; i < 3; i++) await flush();
    const sheet = [...document.querySelectorAll<HTMLElement>("[role=dialog]")].find((d) => d.textContent?.includes("Make a rule"));
    expect(sheet?.textContent).toContain(SHOWN);
    noDigits(everything(document.body), "activity sheet");
  });
});
