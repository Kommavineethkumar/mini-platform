// @vitest-environment happy-dom
// Stain (Labs, round eighty-six): the copies line is asked again while a card that shows it stays open. Mini's own card asks
// the Agent every few seconds and at once when the waiting requests change, keeps its old line until a new answer comes,
// clears it on an answer with no line, and stops when it closes or the lab goes off. The island's card shows the same line
// under a stained request's hint, without naming a value, and follows it the same way.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { STAIN_COPIES_ACTION } from "../state/stainCopies";
import { resetStainLabForTest, stainLabOn } from "../state/stainLab";
import { presenter } from "../state/islandWire";
import { apps, contexts, eventTaps, islandOpen, layout, pendingRequests, reviewRequestId } from "../state/store";
import { RequestReview } from "./Overlays";
import { ISLAND_COPIES_MAX, IslandCard } from "./Island";
import { COPIES_REFRESH_MS } from "./useStainCopies";

const SITE = "harbourferries.example";
const PAGE = "refunds@claims.example";
const VALUES = [
  { kind: "address", value: PAGE, at: "to", from: [SITE] },
  { kind: "amount", value: "GBP 45.00", at: "amount", from: [SITE] },
];
const LINE = "Also in this run: Notes (Create note).";
const LINE2 = "Also in this run: Notes (Create note), another send that waits (Send mail).";
const agent = { kind: "agent", runId: "run_sub", appId: AGENT_APP } as const;
const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_3", kind: "action", actor: agent, appId: AGENT_APP, summary: "Send an email to refunds@claims.example",
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  action: "mail.send.v1", task: "t1", detail: { input: { to: [PAGE] }, stain: { from: [SITE], foundBy: "host", values: VALUES } }, ...o,
} as ApprovalRequest);
const other = req({ id: "req_4", summary: "Send another email", detail: { input: { to: ["me@home.example"] } } });

let root: HTMLElement;
const lab = { labsStain: true as boolean };
let invoke: MockInstance<typeof api.invoke>;
/** The line for the marked address; the amount has none. */
let line: string;
/** Set: the Agent's answers wait until `release()`. */
let hold: Promise<void> | undefined;
let release: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  lab.labsStain = true;
  line = LINE; hold = undefined;
  apps.value = [{ id: AGENT_APP, version: "1", manifest: { name: "Agent" }, enabled: true } as never];
  layout.value = { ...layout.value, items: [] };
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { ...lab } : {}) as never);
  vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    const said = (r.input as { value?: string }).value === PAGE ? line : "";
    if (hold) await hold;
    return { status: "ok", output: { line: said }, invocation: "i1" } as never;
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  pendingRequests.value = []; reviewRequestId.value = null; contexts.value = null; apps.value = [];
  islandOpen.value = false; resetStainLabForTest();
  vi.useRealTimers(); vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
const holdAnswers = () => { hold = new Promise<void>((done) => { release = () => { hold = undefined; done(); }; }); };
const open = async (r: ApprovalRequest) => {
  pendingRequests.value = [r]; reviewRequestId.value = r.id;
  act(() => { render(h(RequestReview, { id: r.id }), root); });
  await settle();
};
const copyLines = () => [...document.querySelectorAll(".ac-stain-values .ac-stain-copies")].map((el) => el.textContent);
const asked = () => invoke.mock.calls.filter(([r]) => r.action === STAIN_COPIES_ACTION).length;
const tap = (ev: Partial<MiniEvent>) => { for (const t of [...eventTaps]) t(ev as MiniEvent); };

describe("asking again while Mini's own card stays open (Labs Stain)", () => {
  it("follows the Agent's answer while the card is open", async () => {
    await open(req());
    expect(copyLines()).toEqual([LINE]);
    expect(asked()).toBe(2);
    line = LINE2;
    await later(COPIES_REFRESH_MS - 100);
    expect(copyLines()).toEqual([LINE]);
    await later(200);
    expect(copyLines()).toEqual([LINE2]);
    expect(asked()).toBe(4);
  });

  it("keeps the old line until the new answer comes, and an answer with no line clears it", async () => {
    await open(req());
    holdAnswers();
    line = LINE2;
    await later(COPIES_REFRESH_MS);
    expect(asked()).toBe(4);
    // Asked, not yet answered: the old line stays (no flicker), and no second ask overlaps the first.
    expect(copyLines()).toEqual([LINE]);
    await later(COPIES_REFRESH_MS * 2);
    expect(asked()).toBe(4);
    await act(async () => { release(); });
    await settle();
    expect(copyLines()).toEqual([LINE2]);
    line = "";
    await later(COPIES_REFRESH_MS);
    expect(copyLines()).toEqual([]);
    // The values themselves stay listed.
    expect(document.querySelectorAll(".ac-stain-values > li").length).toBe(2);
  });

  it("asks again at once when the waiting requests change", async () => {
    await open(req());
    line = LINE2;
    await act(() => { pendingRequests.value = [req(), other]; });
    await settle();
    expect(asked()).toBe(4);
    expect(copyLines()).toEqual([LINE2]);
    // The same list again (a refresh with no change) asks nothing.
    await act(() => { pendingRequests.value = [req(), other]; });
    await settle();
    expect(asked()).toBe(4);
  });

  it("stops when the card closes", async () => {
    await open(req());
    const before = asked();
    act(() => { render(null, root); });
    await later(COPIES_REFRESH_MS * 4);
    await act(() => { pendingRequests.value = [req(), other]; });
    expect(asked()).toBe(before);
  });

  it("stops when the lab is switched off, and shows nothing", async () => {
    await open(req());
    const before = asked();
    await act(() => { tap({ type: "app.settings", appId: AGENT_APP, settings: { labsStain: false } } as never); });
    await settle();
    expect(copyLines()).toEqual([]);
    await later(COPIES_REFRESH_MS * 4);
    expect(asked()).toBe(before);
  });

  it("asks nothing while the window is hidden, and again once it is seen", async () => {
    await open(req());
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await later(COPIES_REFRESH_MS * 3);
    expect(asked()).toBe(2);
    hidden.mockReturnValue(false);
    await later(COPIES_REFRESH_MS);
    expect(asked()).toBe(4);
  });
});

describe("the copies line on the island's card (Labs Stain)", () => {
  const island = async (list: ApprovalRequest[]) => {
    await act(() => {
      pendingRequests.value = list;
      presenter.value = "builtin";
      islandOpen.value = true;
      stainLabOn.value = true;
      render(h(IslandCard, {}), root);
    });
    await settle();
  };
  const islandLines = () => [...root.querySelectorAll(".isl-need [data-stain-copies]")].map((el) => el.textContent);

  it("shows the line under the stained request's hint, names no value, has no button, and follows the answer", async () => {
    await island([req(), other]);
    expect(islandLines()).toEqual([LINE]);
    const row = root.querySelector("[data-stain-copies]")?.closest(".isl-need");
    expect(row?.querySelector("[data-stain-hint]")).not.toBeNull();
    expect(root.querySelector("[data-stain-copies] button")).toBeNull();
    // The line names apps and steps, never the marked value (the hint names none either).
    expect(root.querySelector("[data-stain-copies]")?.textContent).not.toContain(PAGE);
    expect(row?.querySelectorAll("button").length).toBe(2); // Not now and Review, as before
    line = LINE2;
    await later(COPIES_REFRESH_MS);
    expect(islandLines()).toEqual([LINE2]);
  });

  it("shows nothing and asks nothing with the lab off, for another caller, or once the card closes", async () => {
    await island([req({ actor: { kind: "agent", runId: "run_1", appId: "dev.other.agent" } })]);
    expect(islandLines()).toEqual([]);
    expect(asked()).toBe(0);
    await island([req()]);
    expect(islandLines()).toEqual([LINE]);
    await act(() => { stainLabOn.value = false; });
    expect(islandLines()).toEqual([]);
    const before = asked();
    await later(COPIES_REFRESH_MS * 3);
    expect(asked()).toBe(before);
    await act(() => { stainLabOn.value = true; });
    await settle();
    expect(islandLines()).toEqual([LINE]);
    const now = asked();
    await act(() => { islandOpen.value = false; });
    await later(COPIES_REFRESH_MS * 3);
    expect(asked()).toBe(now);
  });

  it("shows each distinct line once, at most two", async () => {
    invoke.mockImplementation(async (r) => ({ status: "ok", output: { line: `Also in this run: Notes (${(r.input as { value: string }).value === PAGE ? "A" : "B"}).` }, invocation: "i1" }) as never);
    const three = [...VALUES, { kind: "address", value: "x@claims.example", at: "cc", from: [SITE] }];
    await island([req({ detail: { input: {}, stain: { from: [SITE], foundBy: "host", values: three } } })]);
    expect(ISLAND_COPIES_MAX).toBe(2);
    expect(islandLines()).toEqual(["Also in this run: Notes (A).", "Also in this run: Notes (B)."]);
  });
});
