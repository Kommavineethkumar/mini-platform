// @vitest-environment happy-dom
// Phone as a remote hand (labs.remotehand) against the shell's own Trust approval card (frame/ApprovalCard.tsx in the review
// dialog, Overlays.tsx). The rule, enforced in the shell: the paired phone's cursor can refuse an agent request but can never
// approve one. A remote click on Allow once, Allow for this task, Always allow… or Connect presses nothing and says so; Don't
// allow is pressed, even at high risk where it is drawn as a danger button. And the shell's host client refuses, while a remote
// press is being dispatched, any call that would answer yes to the agent or widen what it may do (the last of the checks).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { HAND_PRESS_ATTR, pressAt } from "@mini/types/remoteHand";
import { api, HandHeldError } from "../api/client";
import { pendingRequests, reviewRequestId } from "../state/store";
import { __resetRemoteHandForTests, handClickAt } from "../state/remoteHandStore";
import { RequestReview } from "./Overlays";

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_a", kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Send an email to accounts@northwind.example",
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  action: "mail.send.v1", task: "t1", detail: { input: { to: ["accounts@northwind.example"] } }, ...o,
});

let root: HTMLElement;
let decide: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  decide = vi.fn(async () => ({}) as never);
  vi.spyOn(api, "decide").mockImplementation(decide as never);
  vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  pendingRequests.value = []; reviewRequestId.value = null;
  __resetRemoteHandForTests();
  document.documentElement.removeAttribute(HAND_PRESS_ATTR);
  vi.useRealTimers(); vi.restoreAllMocks();
});

/** Open the review dialog and wait out its click-through guard, so a grant button is live for a person's own hand. */
async function open(r: ApprovalRequest) {
  pendingRequests.value = [r]; reviewRequestId.value = r.id;
  act(() => { render(h(RequestReview, { id: r.id }), root); });
  await act(async () => { await vi.advanceTimersByTimeAsync(700); });
}
const offer = (id: string) => {
  const b = document.querySelector<HTMLButtonElement>(`.trust-${id}`);
  if (!b) throw new Error(`no ${id} offer`);
  return b;
};
/** happy-dom does no layout: the element "at" the point is the one the test names. */
const at = (el: Element) => { document.elementFromPoint = vi.fn(() => el) as never; };

describe("a remote click on the shell's Trust approval card", () => {
  it("never presses Allow once, Allow for this task or Always allow…, and says so in the phone's words", async () => {
    await open(req({ action: "browser.navigate.v1", summary: "Open northwind.example", risk: "low", detail: { where: "northwind.example", whereKind: "site" } }));
    // Nor does it open the longer ways: the person does.
    at(offer("more"));
    expect(await handClickAt(document, 10, 10)).toMatchObject({ state: "refused" });
    act(() => { offer("more").click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    for (const id of ["once", "task", "always"]) {
      expect(offer(id).disabled).toBe(false);
      at(offer(id));
      const out = await handClickAt(document, 10, 10);
      expect(out, id).toMatchObject({ state: "refused" });
      expect(out.say).toMatch(/needs your hand on your computer\.$/);
    }
    at(offer("once"));
    expect((await handClickAt(document, 10, 10)).say).toBe("“Allow once” needs your hand on your computer.");
    expect(decide).not.toHaveBeenCalled();
    expect(document.querySelector(".ac-sheet")).toBeNull();
    // The person's own hand still works: the refusal belongs to the remote hand alone.
    act(() => { offer("once").click(); });
    expect(decide).toHaveBeenCalledWith("req_a", "allow_once", undefined);
  });

  it("never presses Connect for an outside agent, but presses Don't connect", async () => {
    const guest = { kind: "external" as const, agentId: "ag_1", name: "Claude Code" };
    await open(req({ kind: "agent_connect", actor: guest, action: undefined, task: undefined, summary: "Claude Code wants to connect to Mini", detail: { agentId: "ag_1", name: "Claude Code" } }));
    at(offer("once"));
    expect(await handClickAt(document, 10, 10)).toEqual({ state: "refused", say: "“Connect” needs your hand on your computer." });
    expect(decide).not.toHaveBeenCalled();
    at(offer("deny"));
    expect(await handClickAt(document, 10, 10)).toEqual({ state: "clicked", say: "" });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(decide.mock.calls.map((c) => c[1])).toEqual(["deny"]);
  });

  it("presses Don't allow, even at high risk where it is drawn as a danger button", async () => {
    await open(req({ risk: "high" }));
    const deny = offer("deny");
    expect(deny.classList.contains("danger")).toBe(true);
    at(deny);
    expect(await handClickAt(document, 10, 10)).toEqual({ state: "clicked", say: "" });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(decide).toHaveBeenCalledWith("req_a", "deny", undefined);
    expect(decide).not.toHaveBeenCalledWith("req_a", expect.stringMatching(/^allow/), expect.anything());
  });

  it("refuses the card's text and anything else inside it but Don't allow", async () => {
    await open(req());
    const cell = document.querySelector(".approval-card .ac-cell");
    if (!cell) throw new Error("no cell");
    at(cell);
    expect((await handClickAt(document, 10, 10)).state).toBe("refused");
  });
});

describe("the host client while a remote press is dispatched", () => {
  it("refuses a yes and every call that widens what the agent may do, but lets a no through", async () => {
    vi.restoreAllMocks();
    const fetch = vi.fn(async () => new Response(JSON.stringify({ id: "req_a" }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    try {
      document.documentElement.setAttribute(HAND_PRESS_ATTR, "");
      await expect(api.decide("req_a", "allow_once")).rejects.toBeInstanceOf(HandHeldError);
      await expect(api.decide("req_a", "allow_always", {})).rejects.toThrow("That needs your hand on your computer.");
      await expect(api.acceptLeash("line_1", {} as never)).rejects.toBeInstanceOf(HandHeldError);
      await expect(api.createRule({} as never)).rejects.toBeInstanceOf(HandHeldError);
      await expect(api.confirmInstall("rev_1", ["net"])).rejects.toBeInstanceOf(HandHeldError);
      expect(fetch).not.toHaveBeenCalled();
      await api.decide("req_a", "deny").catch(() => undefined);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain("/api/v1/requests/req_a/decide");
      document.documentElement.removeAttribute(HAND_PRESS_ATTR);
      // The person's own hand: the same call goes through.
      await api.decide("req_a", "allow_once").catch(() => undefined);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a grant a page's handler would make during a remote press never reaches the host", async () => {
    vi.restoreAllMocks();
    const fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    try {
      // An unlabelled control the verdict lets through (no name, no marks) whose own handler tries to say yes.
      root.innerHTML = '<button type="button" id="b"></button>';
      const b = root.querySelector("#b");
      if (!b) throw new Error("no button");
      let tried: unknown = null;
      b.addEventListener("click", () => { api.decide("req_a", "allow_once").catch((e: unknown) => { tried = e; }); });
      at(b);
      expect(pressAt(document, 1, 1)).toMatchObject({ done: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(tried).toBeInstanceOf(HandHeldError);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
