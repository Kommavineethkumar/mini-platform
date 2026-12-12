// @vitest-environment happy-dom
// Stain (Labs, round eighty-two): the copies on Mini's own card in the shell. For a stained send of one of Mini's own Agent's
// runs, each "Marked:" value gets the Agent's one read-only line of where else the run put it, asked as the person with
// `agent.stain.copies.v1`. No button comes with it, the choices stay the same, and nothing is asked with the lab off, for any
// other caller, or for a card that lists no values.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { STAIN_COPIES_ACTION, copiesAskFor, copiesLineOf, readStainCopies } from "../state/stainCopies";
import { apps, contexts, pendingRequests, reviewRequestId } from "../state/store";
import { RequestReview } from "./Overlays";

const SITE = "harbourferries.example";
const PAGE = "refunds@claims.example";
const VALUES = [
  { kind: "address", value: PAGE, at: "to", from: [SITE] },
  { kind: "amount", value: "GBP 45.00", at: "amount", from: [SITE] },
];
const LINE = "Also in this run: Notes (Create note), another send that waits (Send mail).";
const agent = { kind: "agent", runId: "run_sub", appId: AGENT_APP } as const;
const req = (o: Partial<ApprovalRequest> = {}, stain: Record<string, unknown> = { from: [SITE], foundBy: "host", values: VALUES }): ApprovalRequest => ({
  id: "req_3", kind: "action", actor: agent, summary: "Send an email to refunds@claims.example",
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  action: "mail.send.v1", task: "t1", detail: { input: { to: [PAGE] }, stain }, ...o,
});

let root: HTMLElement;
const lab = { labsStain: true as boolean };
let invoke: MockInstance<typeof api.invoke>;
let answer: (input: Record<string, unknown>) => unknown;
beforeEach(() => {
  vi.useFakeTimers();
  lab.labsStain = true;
  apps.value = [{ id: AGENT_APP, version: "1", manifest: { name: "Agent" }, enabled: true } as never];
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { ...lab } : {}) as never);
  vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
  answer = (input) => ({ status: "ok", output: { line: input.value === PAGE ? LINE : "" }, invocation: "i1" });
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => answer(r.input as Record<string, unknown>) as never);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  pendingRequests.value = []; reviewRequestId.value = null; contexts.value = null; apps.value = [];
  vi.useRealTimers(); vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
const open = async (r: ApprovalRequest) => {
  act(() => { render(null, root); });
  pendingRequests.value = [r]; reviewRequestId.value = r.id;
  act(() => { render(h(RequestReview, { id: r.id }), root); });
  await settle();
};
const copyLines = () => [...document.querySelectorAll(".ac-stain-values .ac-stain-copies")].map((el) => el.textContent);
const offerLabels = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].map((b) => b.textContent?.trim());
const asked = () => invoke.mock.calls.filter(([r]) => r.action === STAIN_COPIES_ACTION).map(([r]) => r.input);

describe("the copies on Mini's own card (Labs Stain)", () => {
  it("shows the Agent's line under the marked value it belongs to, read-only, with the card's choices unchanged", async () => {
    await open(req());
    const rows = [...document.querySelectorAll(".ac-stain-values > li")];
    expect(rows[0]?.querySelector("span")?.textContent).toBe(`Marked: ${PAGE} in to, from ${SITE}`);
    expect(rows[0]?.querySelector(".ac-stain-copies")?.textContent).toBe(LINE);
    // The amount has no copies: no line.
    expect(rows[1]?.querySelector(".ac-stain-copies")).toBeNull();
    expect(copyLines()).toEqual([LINE]);
    // Asked as the person, once per value, about this request of this run only.
    expect(asked()).toEqual([{ run: "run_sub", request: "req_3", value: PAGE }, { run: "run_sub", request: "req_3", value: "GBP 45.00" }]);
    // No Swap, no Show step: the line has no button, and the card's own choices are the stained card's two.
    expect(rows[0]?.querySelector(".ac-stain-copies button")).toBeNull();
    expect(rows[0]?.querySelectorAll("button").length).toBe(0);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
  });

  it("shows nothing with the lab off, and asks nothing", async () => {
    lab.labsStain = false;
    await open(req());
    expect(document.querySelector(".ac-stain-values")).not.toBeNull();
    expect(copyLines()).toEqual([]);
    expect(asked()).toEqual([]);
  });

  it("shows nothing when the card hides the values (no Marked lines), and asks nothing", async () => {
    await open(req({}, { from: [SITE], foundBy: "host" }));
    expect(document.querySelector(".ac-stain")).not.toBeNull();
    expect(document.querySelector(".ac-stain-values")).toBeNull();
    expect(copyLines()).toEqual([]);
    expect(asked()).toEqual([]);
  });

  it("asks nothing for a send that is not one of Mini's own Agent's runs", async () => {
    await open(req({ actor: { kind: "external", agentId: "ag_1", name: "Claude Code" } }));
    await open(req({ actor: { kind: "agent", runId: "run_1", appId: "dev.other.agent" } }));
    expect(copyLines()).toEqual([]);
    expect(asked()).toEqual([]);
  });

  it("shows nothing when the Agent refuses or fails, and the card is otherwise the same", async () => {
    answer = () => ({ status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i1" });
    await open(req());
    expect(copyLines()).toEqual([]);
    invoke.mockRejectedValue(new Error("away"));
    await open(req());
    expect(copyLines()).toEqual([]);
    expect(document.querySelectorAll(".ac-stain-values > li").length).toBe(2);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
  });
});

describe("state/stainCopies", () => {
  it("asks only for a waiting action of Mini's own Agent's run", () => {
    expect(copiesAskFor(req())).toEqual({ run: "run_sub", request: "req_3" });
    expect(copiesAskFor(req({ status: "allowed" }))).toBeUndefined();
    expect(copiesAskFor(req({ kind: "capability" }))).toBeUndefined();
    expect(copiesAskFor(req({ actor: { kind: "user" } }))).toBeUndefined();
    expect(copiesAskFor(req({ actor: { kind: "agent", runId: "", appId: AGENT_APP } }))).toBeUndefined();
  });

  it("keeps only one plain line", async () => {
    expect(copiesLineOf({ line: ` ${LINE} ` })).toBe(LINE);
    for (const bad of [null, {}, { line: 3 }, { line: "" }, { line: "a\nb" }, { line: "x".repeat(601) }]) expect(copiesLineOf(bad)).toBe("");
    // Each value once, at most eight, none too long to ask about.
    const many = [PAGE, PAGE, "x".repeat(201), ...Array.from({ length: 10 }, (_, i) => `u${i}@claims.example`)];
    await readStainCopies(req(), many);
    expect(asked().length).toBe(8);
    expect(asked()[0]).toEqual({ run: "run_sub", request: "req_3", value: PAGE });
  });
});
