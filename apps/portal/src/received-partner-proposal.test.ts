// @vitest-environment happy-dom
import { request as http } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { PortalError } from "./host";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Address, ChatMessage, ConversationKind, PersonMessage } from "@mini/types";
import { setAccount } from "./portal";
import { ConfirmHost } from "./kitx";
import { ReceivedPartnerProposal } from "./sections/ReceivedPartnerProposal";
import { SessionProvider, type Session } from "./session";

const { request, store, context, device } = vi.hoisted(() => ({
  request: vi.fn(), store: new Map<string, unknown>(), context: { workspace: "fixture-ui-workspace" },
  device: {} as {
    key?: string; kv?: {
      get(key: string, workspace?: string): Promise<unknown>;
      compareExchange(key: string, before: unknown, after: unknown, workspace?: string): Promise<boolean>;
    };
  },
}));
vi.mock("./host", async (orig) => ({ ...(await orig<object>()), mini: { portal: { request }, context, kv: {
  get: async (k: string, workspace?: string) => device.kv ? device.kv.get(k, workspace) : store.get(`${workspace}:${k}`),
  compareExchange: async (k: string, before: unknown, after: unknown, workspace?: string) => {
    device.key = k;
    if (device.kv) return device.kv.compareExchange(k, before, after, workspace);
    const key = `${workspace}:${k}`;
    if (JSON.stringify(store.get(key)) !== JSON.stringify(before)) return false;
    if (after === undefined) store.delete(key); else store.set(key, after);
    return true;
  },
} } }));
const root = document.createElement("div");
document.body.append(root);
const orgId = process.env.MINI_P69_RECEIVER_ORG ?? "fixture-org";
const userId = process.env.MINI_P69_RECEIVER_USER ?? "fixture-user";
const origin = process.env.MINI_P69_REVIEW_ORIGIN ?? "origin.example.test";
const conversationId = process.env.MINI_P69_REVIEW_CONVERSATION ?? "cnv-fixture";
const messageId = process.env.MINI_P69_REVIEW_MESSAGE ?? "msg-fixture";
const ordinaryBody = "This DM claims an unverified objective and acceptance.";
const me = `user:${userId}` as Address;
const incoming = {
  id: messageId, conversation: conversationId, body: ordinaryBody,
  from: `user:fixture-sender@${origin}`, origin, seq: 1, mentions: [], hops: 0, at: 1,
} as PersonMessage;
const topic = () => root.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
/** The button labelled `label` (fails the test when there is none). */
const mustButton = (label: string): HTMLButtonElement => {
  const b = button(label);
  if (!b) throw new Error(`No button "${label}"`);
  return b;
};
/** The page's one note field (fails the test when there is none). */
const textarea = (root: ParentNode): HTMLTextAreaElement => {
  const t = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!t) throw new Error("No textarea");
  return t;
};
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)?.disabled, topic()).toBe(false));
  await act(async () => { button(label)?.click(); });
}
async function show(message: ChatMessage = incoming, o = orgId, account = "recipient", kind: ConversationKind = "dm") {
  setAccount("not-the-displayed-account");
  const org = { id: o, name: "Fixture", role: "member", workspaces: [] };
  const noop = async () => {};
  const s: Session = { account, org, me: { user: { id: userId, name: "Recipient", email: "fixture@example.test" }, orgs: [org] },
    role: "member", isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "fixture.example.test", people: [],
    nameOf: () => "Fixture", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 },
    nav: { section: "messages", params: {} }, go: () => {}, switchOrg: () => {}, reloadMe: noop, reloadOrg: noop,
    reloadPeople: noop, refreshBadges: noop, liveOn: false, liveAt: 0 };
  await act(async () => render(h(SessionProvider, { session: s, children: [h(ReceivedPartnerProposal, { message, conversationId, me, kind }), h(ConfirmHost, {})] }), root));
}
const verified = (id = messageId) => ({ messageId: id, proposal: {
  message: `${origin}/msg-sent`, origin, originOrg: "acme", recipient: `user:${userId}@peer.example.test`,
  objective: "Verify the partner release", acceptanceCondition: "Return two deployment notes",
  proposedAt: 1, reviewDigest: "a".repeat(64), readOnly: true, accepted: false,
} });
afterEach(() => {
  render(null, root); request.mockReset(); store.clear(); setAccount("");
  context.workspace = "fixture-ui-workspace"; device.key = undefined; device.kv = undefined;
});

function receiver(base: string, method: string, path: string, body: unknown) {
  const uri = new URL(base);
  if (uri.protocol !== "http:" || uri.hostname !== "127.0.0.1" || !uri.port) throw new Error("Disposable receiving Portal required");
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http(uri.origin + uri.pathname.replace(/\/$/, "") + path, { method, headers: {
      authorization: `Bearer ${process.env.MINI_P69_RECEIVER_TOKEN}`, "content-type": "application/json", "content-length": Buffer.byteLength(data),
    } }, res => {
      let text = ""; res.setEncoding("utf8"); res.on("data", d => { text += d; });
      res.on("end", () => { try { const v = JSON.parse(text); Number(res.statusCode) < 400 ? resolve(v) : reject({ ...v.error, status: res.statusCode }); } catch (e) { reject(e); } });
    });
    req.setTimeout(5000, () => req.destroy(new Error("Fixture timed out"))); req.on("error", reject); req.end(data);
  });
}

it("only explicitly checks the exact remote DM and renders read-only verified terms", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE;
  request.mockImplementation((_a, m, p, b) => base ? receiver(base,m,p,b) : Promise.resolve(p.endsWith("/counter-status") ? { messageId, counter: null } : verified()));
  await show();
  expect(request).not.toHaveBeenCalled();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("Verify the partner release"));
  expect(topic()).toContain("Return two deployment notes");
  expect(topic()).toContain("Read-only. This work has not been accepted or started.");
  expect(topic()).not.toContain(ordinaryBody);
  expect(request.mock.calls).toEqual(["review","counter-status"].map(path =>
    ["recipient","POST",`/orgs/${orgId}/partner-work-orders/received/${path}`,{ conversationId,messageId }]));
  await click("Close proposal review");
  expect(topic()).not.toContain("Return two deployment notes");
  expect(request).toHaveBeenCalledTimes(2);
});

it("never infers a proposal from message text or a notice, bot, local, or other conversation", async () => {
  await show({...incoming, origin: undefined});
  expect(button("Check for partner proposal")).toBeUndefined();
  await show({...incoming, from: `bot:someone/helper@${origin}` as Address});
  expect(button("Check for partner proposal")).toBeUndefined();
  await show({...incoming, conversation: "another-cnv"});
  expect(button("Check for partner proposal")).toBeUndefined();
  await show(incoming, orgId, "recipient","mail");
  expect(button("Check for partner proposal")).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValue({ code:"not_found", status:404 });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("No verified partner proposal"));
  expect(topic()).not.toContain(ordinaryBody);
  expect(topic()).not.toContain("Verified partner proposal");
});

it("drops late terms after an account or message switch and rejects mismatched response IDs", async () => {
  let release!: (v: unknown) => void;
  request.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  await show();
  await click("Check for partner proposal");
  await show({...incoming,id:"msg-new"} as ChatMessage,"another-org","another-account");
  await act(async () => { release(verified()); });
  expect(topic()).not.toContain("Verify the partner release");
  expect(button("Check for partner proposal")?.disabled).toBe(false);
  request.mockResolvedValueOnce(verified());
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("did not verify a proposal for this exact message"));
  expect(topic()).not.toContain("Verify the partner release");
});

it("requires confirmation and checks the exact recorded acceptance after a missing reply", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE;
  let accepted = false;
  let shownReview: ReturnType<typeof verified> | undefined;
  request.mockImplementation(async (_a, m, p, b) => {
    if (p.endsWith("/accept")) {
      if (base) await receiver(base, m, p, b);
      accepted = true;
      throw new Error("The successful acceptance response was dropped in the fixture");
    }
    if (p.endsWith("/counter-status")) return base ? receiver(base,m,p,b) : { messageId, counter: null };
    const result = base ? await receiver(base,m,p,b) as ReturnType<typeof verified> : verified();
    if (!base) result.proposal.accepted = accepted;
    shownReview = result;
    return result;
  });
  const writes = () => request.mock.calls.filter(([, , p]) => p.endsWith("/accept"));
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("Return two deployment notes"));
  expect(writes()).toHaveLength(0);
  await click("Review acceptance");
  await click("Cancel");
  expect(writes()).toHaveLength(0);
  await click("Review acceptance");
  await click("Confirm acceptance");
  await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm acceptance"));
  expect(writes()).toHaveLength(1);
  const body = { conversationId, messageId, reviewDigest: shownReview!.proposal.reviewDigest };
  expect(writes()[0]).toEqual(["recipient","POST",`/orgs/${orgId}/partner-work-orders/received/accept`,body]);
  expect(button("Review acceptance")).toBeUndefined();
  await click("Check recorded decision");
  await vi.waitFor(() => expect(topic()).toContain("Acceptance recorded. Mini did not start any work."));
  expect(shownReview!.proposal.accepted).toBe(true);
  expect(writes()).toHaveLength(1);
  expect(button("Review acceptance")).toBeUndefined();
  await click("Close proposal review");
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("The recipient accepted these terms"));
  expect(writes()).toHaveLength(1);
});

it.skipIf(Boolean(process.env.MINI_P69_RECEIVER_BASE && !process.env.MINI_P69_COUNTER_CASE))("confirms and recovers one exact counteroffer without accepting the original terms", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE;
  let stored: any;
  request.mockImplementation(async (_a, method, path, body) => {
    if (path.endsWith("/counter")) {
      if (base) await receiver(base, method, path, body);
      stored = { revision: 2, baseReviewDigest: body.reviewDigest, counterDigest: "b".repeat(64), objective: body.objective,
        acceptanceCondition: body.acceptanceCondition, proposedAt: 2, state: "pending", accepted: false, workStarted: false };
      throw new Error("Fixture discarded a successful counter reply");
    }
    if (base) return receiver(base, method, path, body);
    if (path.endsWith("counter-status")) return { messageId, counter: stored ?? null };
    return verified();
  });
  const writes = () => request.mock.calls.filter(([, , p]) => p.endsWith("/counter"));
  await show();
  await click("Check for partner proposal");
  await click("Draft counteroffer");
  const field = (text: string) => {
    const label = [...root.querySelectorAll("label")].find(l => l.textContent === text)!;
    return document.getElementById(label.htmlFor) as HTMLTextAreaElement;
  };
  const put = async (label: string, text: string) => {
    await act(async () => {
      const input = field(label);
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await put("Revised objective", "Review release and rollback");
  await put("Revised acceptance condition", "Provide rollback notes and two checks");
  await click("Preview counteroffer");
  expect(writes()).toHaveLength(0);
  const oldConfirm = button("Confirm counteroffer") as HTMLButtonElement;
  await act(async () => {
    const input = field("Revised objective");
    input.value = "Review release and recovery";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    oldConfirm.click();
  });
  expect(writes()).toHaveLength(0);
  expect(button("Confirm counteroffer")).toBeUndefined();

  await click("Preview counteroffer");
  const cancelledConfirm = button("Confirm counteroffer") as HTMLButtonElement;
  await act(async () => { button("Cancel counteroffer")?.click(); cancelledConfirm.click(); });
  expect(writes()).toHaveLength(0);
  await click("Draft counteroffer");
  await put("Revised objective", "Review release and recovery");
  await put("Revised acceptance condition", "Provide rollback notes and two checks");
  await click("Preview counteroffer");
  expect(topic()).toContain("Exact revised terms");
  expect(topic()).toContain("Review release and recovery");
  expect(writes()).toHaveLength(0);
  await click("Confirm counteroffer");
  await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm the counteroffer"));
  expect(writes()).toHaveLength(1);
  expect(writes()[0]?.[3]).toMatchObject({ conversationId, messageId, objective:"Review release and recovery", acceptanceCondition:"Provide rollback notes and two checks" });
  await click("Check recorded counteroffer");
  await vi.waitFor(() => expect(topic()).toContain("Counteroffer recorded. No terms have been accepted."));
  expect(topic()).toContain("Counteroffer pending · revision 2");
  expect(topic()).toContain("Verify the partner release");
  expect(button("Review acceptance")).toBeUndefined();
  await click("Close proposal review");
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("Counteroffer pending · revision 2"));
  expect(writes()).toHaveLength(1);
  expect(request.mock.calls.some(([, , p]) => p.endsWith("/accept"))).toBe(false);
});

it.skipIf(!process.env.MINI_P69_SETTLED_COUNTER_CASE)("recipient reads revised agreement without accepting the original", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE!;
  request.mockImplementation((_a, m, p, b) => {
    if (!p.endsWith("/review") && !p.endsWith("/counter-status")) throw new Error("Only read-only routes are needed");
    return receiver(base, m, p, b);
  });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("The sender accepted the revised terms. Mini did not start any work."));
  expect(topic()).toContain("Verify the partner release");
  expect(topic()).toContain("Review release and recovery");
  expect(button("Review acceptance")).toBeUndefined();
  expect(button("Draft counteroffer")).toBeUndefined();
});

it("a stale acceptance refusal leads to a read-only withdrawal without resubmitting", async () => {
  let withdrawn = false;
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/accept")) {
      withdrawn = true;
      throw { status: 409, code: "conflict", detail: { code: "partner_proposal_withdrawn" } };
    }
    if (p.endsWith("/counter-status")) return { messageId, counter: null };
    const v = verified();
    return withdrawn ? { ...v, proposal: { ...v.proposal, withdrawnAt: 3 } } : v;
  });
  await show();
  await click("Check for partner proposal");
  await click("Review acceptance");
  await click("Confirm acceptance");
  await vi.waitFor(() => expect(topic()).toContain("The sender withdrew this proposal."));
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("It cannot be accepted or revised."));
  expect(topic()).toContain("Verify the partner release");
  expect(button("Review acceptance")).toBeUndefined();
  expect(button("Draft counteroffer")).toBeUndefined();
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/accept"))).toHaveLength(1);
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/counter"))).toHaveLength(0);
});

it("only the verified current message can display withdrawal after scope changes", async () => {
  let release!: (v: unknown) => void;
  request.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  await show();
  await click("Check for partner proposal");
  await show(incoming, "other-org", "other-account");
  const v = verified();
  await act(async () => { release({ ...v, proposal: { ...v.proposal, withdrawnAt: 4 } }); });
  expect(topic()).not.toContain("withdrew");
  expect(topic()).not.toContain("Verify the partner release");
  request.mockResolvedValueOnce({ ...v, proposal: { ...v.proposal, withdrawnAt: 4, accepted: true } });
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("did not verify a proposal"));
  expect(button("Review acceptance")).toBeUndefined();
});

it("does not mistake an unavailable counter for an older Portal and reopen acceptance", async () => {
  request.mockImplementation(async (_a, _m, path) => {
    if (path.endsWith("/counter-status")) throw { status: 404, code: "not_found", detail: { code: "partner_proposal_unavailable" } };
    return verified();
  });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("The counteroffer status could not be checked."));
  expect(button("Review acceptance")).toBeUndefined();
  expect(button("Draft counteroffer")).toBeUndefined();
});

it.skipIf(!process.env.MINI_P69_RECEIVER_WITHDRAWAL_CASE || !process.env.MINI_P69_RECEIVER_BASE)("recipient renders the verified withdrawal after reconnect", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE!;
  request.mockImplementation((_a, m, p, b) => {
    if (!p.endsWith("/review") && !p.endsWith("/counter-status")) throw new Error("Only read-only routes are needed");
    return receiver(base, m, p, b);
  });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("The sender withdrew the revised terms. Mini did not start any work."));
  expect(topic()).toContain("The sender withdrew this proposal. It cannot be accepted or revised.");
  expect(topic()).toContain("Review the handoff");
  expect(topic()).toContain("Review recovery too");
  expect(button("Review acceptance")).toBeUndefined();
  expect(button("Draft counteroffer")).toBeUndefined();
  expect(request.mock.calls).toHaveLength(2);
});

it("a delayed result reply cannot restore details after a fresh unavailable check", async () => {
  const verifiedProposal = verified();
  verifiedProposal.proposal.accepted = true;
  let resolveOld!: (v: unknown) => void;
  let calls = 0;
  request.mockImplementation(async (_a, m, p) => {
    expect(m).toBe("POST");
    if (p.endsWith("/review")) return verifiedProposal;
    if (p.endsWith("/result-status") && ++calls === 1) return new Promise(resolve => { resolveOld = resolve; });
    if (p.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
    if (p.endsWith("/result-versions")) throw { status: 404, code: "not_found", message: "No such endpoint." };
    throw new Error("Only read-only routes are needed");
  });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("The recipient accepted these terms."));
  expect(calls).toBe(0);
  await click("Check attached result");
  await click("Close result details");
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("The attached result is no longer available. The agreement is unchanged."));
  await act(async () => { resolveOld({ messageId, result: {
    state: "available", agreement: { revision: 1, digest: verifiedProposal.proposal.reviewDigest },
    resultDigest: "d".repeat(64), attachedAt: 5, readOnly: true, accepted: false, workStarted: false,
    artifact: { title: "Protected old result", kind: "report", expiresAt: Date.now() + 60_000 },
  } }); });
  expect(topic()).not.toContain("Protected old result");
  expect(topic()).toContain("Verify the partner release");
  expect(topic()).toContain("The attached result is no longer available.");
});

it("refuses attached result metadata from a different message or agreement", async () => {
  const v = verified();
  v.proposal.accepted = true;
  let mismatchMessage = true;
  request.mockImplementation(async (_a, _m, path) => path.endsWith("/review") ? v : {
    messageId: mismatchMessage ? "other-message" : messageId,
    result: { state: "available", agreement: { revision: 1, digest: "c".repeat(64) }, resultDigest: "d".repeat(64),
      readOnly: true, accepted: false, workStarted: false, attachedAt: 1,
      artifact: { title: "Unrelated private result", kind: "report", expiresAt: Date.now() + 60_000 } },
  });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("did not verify an attached result"));
  expect(topic()).not.toContain("Unrelated private result");
  mismatchMessage = false;
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("did not verify an attached result"));
  expect(topic()).not.toContain("Unrelated private result");
});

it.skipIf(!process.env.MINI_P69_RESULT_VISIT)("recipient reads exact result status after opening the verified agreement", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE!;
  const mode = process.env.MINI_P69_RESULT_VISIT;
  const revision = mode === "available-v1" ? 1 : 2;
  request.mockImplementation((_a, m, p, b) => {
    if (!p.endsWith("/review") && !p.endsWith("/counter-status") && !p.endsWith("/result-status") && !p.endsWith("/result-open") && !p.endsWith("/result-versions")) {
      throw new Error("Only read-only routes are needed");
    }
    return receiver(base, m, p, b);
  });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain(revision === 1 ? "The recipient accepted these terms." : "The sender accepted the revised terms."));
  expect(topic()).not.toContain("Launch packet");
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-status"))).toHaveLength(0);
  const check = button("Check attached result");
  if (!check || check.disabled) throw new Error("Missing result status check");
  await act(() => { check.click(); check.click(); });
  if (mode === "unavailable-v2") {
    await vi.waitFor(() => expect(topic()).toContain("The attached result is no longer available. The agreement is unchanged."));
    expect(topic()).not.toContain("Launch packet");
    expect(button("Open attached artifact")).toBeUndefined();
  } else {
    await vi.waitFor(() => expect(topic()).toContain(`Attached result · Agreement revision ${revision}`));
    expect(topic()).toContain("Launch packet");
    expect(topic()).toContain(mode === "available-v1" ? "The recipient accepted the result." : "This result has not been accepted.");
  }
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-open"))).toHaveLength(0);
  if (mode === "available-v2") {
    const open = button("Open attached artifact");
    if (!open || open.disabled) throw new Error("Missing available result");
    await act(() => { open.click(); open.click(); });
    await vi.waitFor(() => expect(topic()).toContain("Only the approved fixture result"));
    expect(topic()).toContain("Read-only attached artifact");
    expect(topic()).toContain("This result has not been accepted.");
    const opens = request.mock.calls.filter(([, , p]) => p.endsWith("/result-open"));
    expect(opens.map(([a, m, , body]) => [a, m, body])).toEqual([
      ["recipient", "POST", { conversationId, messageId, resultDigest: expect.stringMatching(/^[a-f0-9]{64}$/) }],
    ]);
  }
  expect(topic()).toContain("Review the same release");
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-status")).map(([a,m,,b]) => [a,m,b])).toEqual([
    ["recipient","POST",{conversationId,messageId}],
  ]);
  await click("Close proposal review");
  expect(topic()).not.toContain("Launch packet");
  expect(topic()).not.toContain("Only the approved fixture result");
});

it("opens a delayed artifact once and never repaints it after the result is closed", async () => {
  const v = verified(); v.proposal.accepted = true;
  let release!: (value: unknown) => void;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "c".repeat(64);
  const artifact = { title: "Checked fixture result", kind: "report", expiresAt: Date.now() + 60_000 };
  request.mockImplementation(async (_a, _m, p, b) => {
    if (p.endsWith("/review")) return v;
    if (p.endsWith("/result-status")) return { messageId, result: { state: "available", agreement, resultDigest,
      attachedAt: 2, artifact, readOnly: true, accepted: false, workStarted: false } };
    if (p.endsWith("/result-open")) {
      expect(b).toEqual({ conversationId, messageId, resultDigest });
      return new Promise(resolve => { release = resolve; });
    }
    throw new Error("Unexpected mutation during artifact open");
  });
  await show();
  await click("Check for partner proposal");
  const check = button("Check attached result");
  if (!check || check.disabled) throw new Error("Missing result status check");
  await act(() => { check.click(); check.click(); });
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-status")).map(c => c[3])).toEqual([{ conversationId, messageId }]);
  await vi.waitFor(() => expect(button("Open attached artifact")?.disabled).toBe(false));
  const open = button("Open attached artifact");
  if (!open) throw new Error("Missing attached artifact button");
  await act(() => { open.click(); open.click(); });
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-open")).map(c => c[3])).toEqual([{ conversationId, messageId, resultDigest }]);
  const close = button("Close result details");
  if (!close) throw new Error("Missing close result button");
  await act(() => { close.focus(); close.click(); });
  expect(document.activeElement).toBe(check);
  await act(async () => { release({ messageId, agreement, resultDigest, readOnly: true, resultAccepted: false, workStarted: false,
    artifact: { ...artifact, content: "<strong>Hidden fixture bytes</strong>" } }); });
  expect(document.activeElement).toBe(check);
  expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-status"))).toHaveLength(1);
  expect(topic()).not.toContain("Hidden fixture bytes");
  expect(topic()).not.toContain("Checked fixture result");
  expect(topic()).toContain("The recipient accepted these terms.");
});

it("P126 opens only the current revised result and ignores a delayed same-title predecessor", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE;
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "c".repeat(64), revisedDigest = process.env.MINI_P126_RESULT_DIGEST ?? "d".repeat(64);
  const artifact = { title: "Launch packet", kind: "report", expiresAt: Date.now() + 60_000 };
  const exactBytes = "Only the new fixture recovery evidence";
  let release!: (value: unknown) => void;
  let published = !!base, revoked = false, returnPredecessor = false;
  request.mockImplementation(async (_a, m, p, b) => {
    expect(m).toBe("POST");
    if (base) return receiver(base, m, p, b);
    if (p.endsWith("/review")) return v;
    if (p.endsWith("/counter-status")) return { messageId, counter: null };
    if (p.endsWith("/result-status")) return { messageId, result: published ? { state: "unavailable" } : {
      state: "available", agreement, resultDigest, attachedAt: 2, artifact, readOnly: true, accepted: false, workStarted: false,
    } };
    if (p.endsWith("/result-open")) return new Promise(resolve => { release = resolve; });
    if (p.endsWith("/result-versions")) return { messageId, protocolVersion: 2, current: {
      version: returnPredecessor ? 1 : 2, resultDigest: returnPredecessor ? resultDigest : revisedDigest,
      agreement, attachedAt: 3, reviewState: "awaitingReview", available: !revoked, artifact: revoked ? null : artifact,
    } };
    if (p.endsWith("/result-version-open")) return { messageId, version: 2, agreement, resultDigest: revisedDigest,
      readOnly: true, workStarted: false, resultAccepted: false, artifact: { ...artifact, content: exactBytes } };
    throw new Error("Unexpected request during revision open");
  });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  if (!base) {
    await click("Open attached artifact");
    published = true;
    await click("Close result details");
    await click("Check attached result");
  }
  await vi.waitFor(() => expect(topic()).toContain("Revised result · Version 2 · Agreement revision 1"));
  expect(topic()).toContain("This revision has not been approved.");
  expect(topic()).toContain("Launch packet");
  expect(topic()).not.toContain(exactBytes);
  expect(button("Open attached artifact")).toBeUndefined();
  const open = button("Open revised artifact");
  if (!open || open.disabled) throw new Error("Missing available revised result");
  await act(() => { open.click(); open.click(); });
  await vi.waitFor(() => expect(topic()).toContain(exactBytes));
  expect(topic()).toContain("Read-only revised artifact");
  expect(topic()).toContain("This revision has not been approved.");
  const opens = request.mock.calls.filter(([, , p]) => p.endsWith("/result-version-open"));
  expect(opens.map(([a, m, , body]) => [a, m, body])).toEqual([
    ["recipient", "POST", { conversationId, messageId, version: 2, resultDigest: revisedDigest }],
  ]);
  if (!base) {
    await act(async () => { release({ messageId, agreement, resultDigest, readOnly: true, resultAccepted: false,
      workStarted: false, artifact: { ...artifact, content: "Original same-title artifact must not return" } }); });
    expect(topic()).not.toContain("Original same-title artifact");
    expect(topic()).toContain(exactBytes);
    expect(button("Review result acceptance")).toBeUndefined();
    revoked = true;
    await click("Check attached result");
    await vi.waitFor(() => expect(topic()).toContain("This revised artifact is no longer available."));
    expect(topic()).not.toContain(exactBytes);
    expect(button("Open revised artifact")).toBeUndefined();
    returnPredecessor = true;
    await click("Check attached result");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not verify the current revised result"));
    expect(button("Open attached artifact")).toBeUndefined();
    expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-status"))).toHaveLength(2);
  }
  expect(request.mock.calls.filter(([, , p]) => /accept$|approve$|request-changes$/.test(p))).toHaveLength(0);
});


function mockCleanRevisedApproval(read: () => unknown) {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "d".repeat(64);
  const exact = { conversationId, messageId, version: 2, resultDigest };
  const summary = { version: 2, agreement, resultDigest, attachedAt: 4, reviewState: "awaitingReview", available: false, artifact: null };
  const compareExchange = vi.fn(async () => false);
  device.kv = { get: async () => undefined, compareExchange };
  request.mockImplementation(async (account, method, path, body) => {
    expect(account).toBe("recipient");
    expect(method).toBe("POST");
    if (path.endsWith("/review")) return v;
    if (path.endsWith("/counter-status")) return { messageId, counter: null };
    if (path.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
    if (path.endsWith("/result-versions")) return { messageId, protocolVersion: 2, current: summary };
    if (path.endsWith("/result-version-approval")) {
      expect(body).toEqual(exact);
      return read();
    }
    throw new Error(`Unexpected receipt check action: ${path}`);
  });
  const reply = { messageId, version: 2, agreement, resultDigest, approval: { acceptedAt: 10, workStarted: false } };
  return { reply, exact, compareExchange };
}

async function showCleanRevision() {
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("This revised artifact is no longer available."));
  await vi.waitFor(() => expect(button("Check revised result approval")?.disabled,
    "A clean profile must allow an explicit read of the exact revised approval").toBe(false));
}

it("P3714 clean recipient checks only the exact revised approval, without private marker or artifact", async () => {
  let result: unknown;
  let offline = true, accessLost = false;
  const { reply, exact, compareExchange } = mockCleanRevisedApproval(() => {
    if (offline) throw new Error("Fixture peer offline");
    if (accessLost) throw new PortalError("forbidden", "Fixture message access was removed.", 403);
    return result;
  });
  await showCleanRevision();
  const before = request.mock.calls.length;
  const check = mustButton("Check revised result approval");
  const failure = "Portal could not verify approval for this exact revised result.";
  const absent = "No approval is recorded for this exact revision.";
  await act(() => { check.click(); check.click(); });
  await vi.waitFor(() => expect(topic()).toContain(failure));
  expect(topic()).not.toContain(absent);
  expect(request.mock.calls).toHaveLength(before + 1);

  offline = false;
  await show();
  expect(request.mock.calls).toHaveLength(before + 1);
  for (const incorrect of [
    { ...reply, resultDigest: "e".repeat(64) },
    { ...reply, messageId: "a-different-message" },
    { ...reply, agreement: { ...reply.agreement, digest: "b".repeat(64) } },
    { ...reply, approval: { ...reply.approval, acceptedAt: 3 } },
    { ...reply, approval: undefined },
  ]) {
    result = incorrect;
    await click("Check revised result approval");
    await vi.waitFor(() => expect(topic()).toContain(failure));
    expect(topic()).not.toContain("Version 2 approval recorded");
    expect(topic()).not.toContain(absent);
  }
  result = { ...reply, approval: null };
  await click("Check revised result approval");
  await vi.waitFor(() => expect(topic()).toContain(absent));
  expect(topic()).not.toContain(failure);

  result = reply;
  await click("Check revised result approval");
  await vi.waitFor(() => expect(topic()).toContain("Version 2 approval recorded"));
  expect(topic()).not.toContain("This revision has not been approved.");
  expect(topic()).toContain("This revised artifact is no longer available.");
  expect(button("Open revised artifact")).toBeUndefined();

  result = { ...reply, approval: null };
  await click("Check revised result approval");
  await vi.waitFor(() => expect(topic()).toContain(failure));
  expect(topic()).toContain("Version 2 approval recorded");
  expect(topic()).not.toContain(absent);

  accessLost = true;
  await click("Check revised result approval");
  await vi.waitFor(() => expect(topic()).toContain("This approval receipt is no longer available."));
  expect(topic()).not.toContain("Version 2 approval recorded");
  expect(topic()).not.toContain("Revised result · Version 2");
  expect(button("Check revised result approval")).toBeUndefined();
  expect(request.mock.calls.slice(before)).toEqual(Array.from({ length: 10 }, () =>
    ["recipient", "POST", `/orgs/${orgId}/partner-work-orders/received/result-version-approval`, exact]));
  expect(compareExchange).not.toHaveBeenCalled();
});

it("P3714 clean recipient hides confirmed approval after leaving the workspace", async () => {
  let complete!: (value: unknown) => void;
  const held = new Promise(resolve => { complete = resolve; });
  let result: unknown;
  const { reply, exact, compareExchange } = mockCleanRevisedApproval(() => result);
  await showCleanRevision();
  const before = request.mock.calls.length;
  result = reply;
  await click("Check revised result approval");
  await vi.waitFor(() => expect(topic()).toContain("Version 2 approval recorded"));
  expect(topic()).toContain("Approval recorded for this revision.");

  result = held;
  const stale = mustButton("Check revised result approval");
  await click("Check revised result approval");
  expect(request.mock.calls.at(-1)?.[3]).toEqual(exact);
  // Update the SDK context while this old component is still mounted. The
  // settled request can trigger a child render before the parent rekeys it.
  context.workspace = "a-different-workspace";
  await act(async () => { complete(reply); await held; });
  await vi.waitFor(() => expect(topic(), "A confirmed receipt cannot remain visible outside its opening workspace")
    .not.toContain("Version 2 approval recorded"));
  expect(topic()).not.toContain("Revised result · Version 2");
  expect(topic()).not.toContain("Approval recorded for this revision.");
  expect(button("Check revised result approval")).toBeUndefined();
  await act(() => stale.click());
  expect(request.mock.calls).toHaveLength(before + 2);
  expect(compareExchange).not.toHaveBeenCalled();
});

it("P3714 retains a revised summary when both legacy workspace contexts are unset", async () => {
  Object.assign(context, { workspace: undefined });
  const { compareExchange } = mockCleanRevisedApproval(() => { throw new Error("No receipt read was requested"); });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("Revised result · Version 2"));
  expect(topic()).toContain("This revised artifact is no longer available.");
  expect(button("Check revised result approval")).toBeUndefined();
  expect(request.mock.calls.filter(([, , path]) => path.endsWith("/result-version-approval"))).toHaveLength(0);
  expect(compareExchange).not.toHaveBeenCalled();
});

it.each([1, 2])("retries a saved original result decision marker of type %i without sending", async (v) => {
  const response = verified(); response.proposal.accepted = true;
  const workspace = context.workspace;
  const digest = createHash("sha256").update(JSON.stringify(["recipient", orgId, userId, conversationId, messageId, 1, response.proposal.reviewDigest])).digest("hex");
  const key = `partner-result-approval:${digest}`;
  const saved = { v, resultDigest: "d".repeat(64), nonce: "2c481242-1e2a-4226-ac90-f7cf899fcbae",
    ...(v === 2 ? { noteDigest: "e".repeat(64) } : {}) };
  let reads = 0;
  const compareExchange = vi.fn(async () => false);
  device.kv = {
    get: async (k, ws) => {
      expect(ws).toBe(workspace);
      if (k !== key) return undefined;
      if (++reads === 1) throw new Error("Temporary local read failure");
      return saved;
    },
    compareExchange,
  };
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/review")) return response;
    if (p.endsWith("/counter-status")) return { messageId, counter: null };
    throw new Error(`Unexpected Portal call: ${p}`);
  });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(topic()).toContain("The private approval check is unavailable."));
  const calls = request.mock.calls.length;
  await click("Retry saved result check");
  await vi.waitFor(() => expect(button(v === 1 ? "Check recorded approval" : "Check recorded changes")?.disabled).toBe(false));
  expect(reads).toBe(2);
  expect(request.mock.calls).toHaveLength(calls);
  expect(compareExchange).not.toHaveBeenCalled();
});

it("retries a saved revised approval locally without opening or approving an artifact", async () => {
  const v = verified(); v.proposal.accepted = true;
  const workspace = context.workspace;
  const digest = createHash("sha256").update(JSON.stringify(["recipient", orgId, userId, conversationId, messageId, 1, v.proposal.reviewDigest, 2])).digest("hex");
  const key = `partner-revision-approval:${digest}`;
  const saved = { version: 2, resultDigest: "d".repeat(64), nonce: "2c481242-1e2a-4226-ac90-f7cf899fcbae", publishedAt: 4 };
  let reads = 0;
  device.kv = {
    get: async (k, ws) => {
      expect(ws).toBe(workspace);
      if (k !== key) return undefined;
      if (++reads === 1) throw new Error("Temporary local read failure");
      return saved;
    },
    compareExchange: async () => { throw new Error("Retry must not write"); },
  };
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/review")) return v;
    if (p.endsWith("/counter-status")) return { messageId, counter: null };
    throw new Error(`Unexpected Portal call: ${p}`);
  });
  await show();
  await click("Check for partner proposal");
  await vi.waitFor(() => expect(reads).toBe(1));
  const calls = request.mock.calls.length;
  await vi.waitFor(() => expect(button("Retry saved revised approval check")?.disabled).toBe(false));
  const retry = mustButton("Retry saved revised approval check");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(button("Check revised result approval")?.disabled).toBe(false));
  expect(reads).toBe(2);
  expect(request.mock.calls).toHaveLength(calls);
});

it.each([
  { scenario: "exact publication", selectedDigest: "d".repeat(64), attachedAt: 4, approved: true },
  { scenario: "different digest", selectedDigest: "e".repeat(64), attachedAt: 4, approved: false },
  { scenario: "receipt predates publication", selectedDigest: "d".repeat(64), attachedAt: 11, approved: false },
])("keeps a checked version 2 receipt separate from a lagging summary: $scenario", async ({ selectedDigest, attachedAt, approved }) => {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "d".repeat(64);
  const digest = createHash("sha256").update(JSON.stringify(["recipient", orgId, userId, conversationId, messageId, 1, agreement.digest, 2])).digest("hex");
  const key = context.workspace + ":partner-revision-approval:" + digest;
  store.set(key, { version: 2, resultDigest, nonce: "2c481242-1e2a-4226-ac90-f7cf899fcbae", publishedAt: 4 });
  const summary = { version: 2, agreement, resultDigest: selectedDigest, attachedAt,
    reviewState: "awaitingReview", available: false, artifact: null };
  request.mockImplementation(async (account, _method, path, body) => {
    expect(account).toBe("recipient");
    if (path.endsWith("/review")) return v;
    if (path.endsWith("/counter-status")) return { messageId, counter: null };
    if (path.endsWith("/result-version-approval")) {
      expect(body).toEqual({ conversationId, messageId, version: 2, resultDigest });
      return { messageId, version: 2, agreement, resultDigest, approval: { acceptedAt: 10, workStarted: false } };
    }
    if (path.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
    if (path.endsWith("/result-versions")) return { messageId, protocolVersion: 2, current: summary };
    throw new Error("Unexpected request in the read-only fixture");
  });

  await show();
  await click("Check for partner proposal");
  await click("Check revised result approval");
  await vi.waitFor(() => expect(topic()).toContain("Version 2 approval recorded"));
  await vi.waitFor(() => expect(store.has(key)).toBe(false));
  const before = request.mock.calls.length;
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("This revised artifact is no longer available"));
  expect(topic()).toContain("Version 2 approval recorded");
  if (approved) {
    expect(topic(), "Exact confirmed revision must not still look unapproved").not.toContain("This revision has not been approved.");
    expect(topic()).toContain("Approval recorded for this revision.");
  } else {
    expect(topic()).toContain("This revision has not been approved.");
    expect(topic()).not.toContain("Approval recorded for this revision.");
  }
  expect(request.mock.calls.slice(before).map(([, , path]) => path.split("/").at(-1)))
    .toEqual(["result-status", "result-versions"]);
  expect(request.mock.calls.some(([, , path]) => path.endsWith("/result-version-open") || path.endsWith("/result-version-approve"))).toBe(false);
  expect(button("Open revised artifact")).toBeUndefined();
  expect(button("Review revised result approval")).toBeUndefined();
});

it.each(["direct", "lost reply"] as const)(
  "P3752 distinguishes verified revised approval from an uncleared device check (%s)", async mode => {
    const v = verified(); v.proposal.accepted = true;
    const agreement = { revision: 1, digest: v.proposal.reviewDigest };
    const resultDigest = "d".repeat(64);
    const artifact = { title: "Synthetic revised result", kind: "report", expiresAt: Date.now() + 60_000 };
    const body = { conversationId, messageId, version: 2, resultDigest };
    const approval = { messageId, version: 2, agreement, resultDigest, approval: { acceptedAt: 10, workStarted: false } };
    const savedCheck = "The approval is recorded. Mini hasn’t confirmed clearing the saved check on this device.";
    let clears = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const workspace = context.workspace;
    device.kv = {
      get: async (key, scope) => {
        expect(scope).toBe(workspace);
        return store.get(key);
      },
      compareExchange: async (key, before, after, scope) => {
        expect(scope).toBe(workspace);
        if (JSON.stringify(store.get(key)) !== JSON.stringify(before)) return false;
        if (after === undefined) {
          if (++clears === 1) { await held; throw new Error("Local cleanup fixture is unavailable"); }
          store.delete(key);
        } else store.set(key, after);
        return true;
      },
    };
    request.mockImplementation(async (account, method, path, sent) => {
      expect(account).toBe("recipient");
      expect(method).toBe("POST");
      if (path.endsWith("/review")) return v;
      if (path.endsWith("/counter-status")) return { messageId, counter: null };
      if (path.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
      if (path.endsWith("/result-versions")) return { messageId, protocolVersion: 2, current: {
        version: 2, agreement, resultDigest, attachedAt: 4, reviewState: "awaitingReview", available: true, artifact,
      }};
      if (path.endsWith("/result-version-open")) return { messageId, version: 2, agreement, resultDigest, readOnly: true,
        resultAccepted: false, workStarted: false, artifact: { ...artifact, content: "Synthetic revised bytes" } };
      if (path.endsWith("/result-version-approve")) {
        expect(sent).toEqual(body);
        if (mode === "lost reply") throw new Error("Fixture lost the original approval reply");
        return approval;
      }
      if (path.endsWith("/result-version-approval")) { expect(sent).toEqual(body); return approval; }
      throw new Error("Unexpected fixture request");
    });

    await show();
    await click("Check for partner proposal"); await click("Check attached result"); await click("Open revised artifact");
    await click("Review revised result approval"); await click("Confirm revised result approval");
    const unconfirmed = "A previous approval for version 2 is unconfirmed.";
    if (mode === "lost reply") {
      await vi.waitFor(() => expect(mustButton("Check revised result approval").disabled).toBe(false));
      expect(topic()).toContain(unconfirmed);
      expect(topic()).not.toContain(savedCheck);
      await click("Check revised result approval");
    }
    try {
      await vi.waitFor(() => expect(clears).toBe(1));
      expect(store.size).toBe(1);
      expect(topic()).toContain("Version 2 approval recorded");
      expect(topic(), "A verified portal approval must not be labeled unconfirmed during device cleanup").not.toContain(unconfirmed);
      expect(topic()).toContain(savedCheck);
    } finally { await act(async () => { release(); }); }

    await vi.waitFor(() => expect(mustButton("Check revised result approval").disabled).toBe(false));
    expect(topic()).toContain(savedCheck);
    expect(store.size).toBe(1);
    expect(button("Review revised result approval")).toBeUndefined();
    await click("Check revised result approval");
    await vi.waitFor(() => expect(store.size).toBe(0));
    expect(topic()).toContain("Version 2 approval recorded");
    expect(topic()).not.toContain(savedCheck);
    expect(clears).toBe(2);
    const calls = (suffix: string) => request.mock.calls.filter(([, , path]) => path.endsWith(suffix));
    expect(calls("/result-version-open")).toHaveLength(1);
    expect(calls("/result-version-approve")).toHaveLength(1);
    expect(calls("/result-version-approval")).toHaveLength(mode === "lost reply" ? 2 : 1);
  },
);

it("cannot approve a revised partner result from a closed review", async () => {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "d".repeat(64);
  const artifact = { title: "Revised fixture result", kind: "report", expiresAt: Date.now() + 60_000 };
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/review")) return v;
    if (p.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
    if (p.endsWith("/result-versions")) return { messageId, protocolVersion: 2, current: {
      version: 2, agreement, resultDigest, attachedAt: 4, reviewState: "awaitingReview", available: true, artifact,
    } };
    if (p.endsWith("/result-version-open")) return { messageId, version: 2, agreement, resultDigest, readOnly: true,
      resultAccepted: false, workStarted: false, artifact: { ...artifact, content: "Synthetic revised report" } };
    if (p.endsWith("/result-version-approve")) return { messageId, version: 2, agreement, resultDigest, approval: { acceptedAt: 10, workStarted: false } };
    throw new Error("Unexpected request");
  });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await click("Open revised artifact");
  await vi.waitFor(() => expect(button("Review revised result approval")?.disabled).toBe(false));
  const stale = mustButton("Review revised result approval");
  const writes = () => request.mock.calls.filter(([, , path]) => path.endsWith("/result-version-approve"));
  await act(() => { mustButton("Close result details").click(); stale.click(); });
  expect(button("Confirm revised result approval")).toBeUndefined();
  expect(writes()).toHaveLength(0);
  expect(store.size).toBe(0);

  await click("Check attached result");
  await click("Open revised artifact");
  await click("Review revised result approval");
  await click("Confirm revised result approval");
  await vi.waitFor(() => expect(topic()).toContain("Version 2 approval recorded"));
  expect(writes().map(([, , , body]) => body)).toEqual([{ conversationId, messageId, version: 2, resultDigest }]);
  expect(store.size).toBe(0);
});

it("cannot approve an original partner result from a closed review", async () => {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "c".repeat(64);
  const artifact = { title: "Checked fixture result", kind: "report", expiresAt: Date.now() + 60_000 };
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/review")) return v;
    if (p.endsWith("/result-status")) return { messageId, result: { state: "available", agreement, resultDigest,
      attachedAt: 2, artifact, readOnly: true, accepted: false, workStarted: false } };
    if (p.endsWith("/result-open")) return { messageId, agreement, resultDigest, readOnly: true, resultAccepted: false, workStarted: false,
      artifact: { ...artifact, content: "Synthetic partner report" } };
    if (p.endsWith("/result-accept")) throw new Error("Fixture withheld request before Portal");
    throw new Error("Unexpected request");
  });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await click("Open attached artifact");
  await vi.waitFor(() => expect(button("Review result acceptance")?.disabled).toBe(false));
  const stale = mustButton("Review result acceptance");
  await act(() => { mustButton("Close result details").click(); stale.click(); });
  expect(button("Confirm result acceptance")).toBeUndefined();
  expect(request.mock.calls.filter(([, , path]) => path.endsWith("/result-accept"))).toHaveLength(0);
  expect(store.size).toBe(0);

  await click("Check attached result");
  await click("Open attached artifact");
  await click("Review result acceptance");
  await click("Confirm result acceptance");
  await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm acceptance."));
  expect(request.mock.calls.filter(([, , path]) => path.endsWith("/result-accept"))).toHaveLength(1);
});

it("keeps an unconfirmed result approval across reopening and checks without another send", async () => {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "c".repeat(64);
  const artifact = { title: "Checked fixture result", kind: "report", expiresAt: Date.now() + 60_000 };
  let recorded: unknown = null;
  request.mockImplementation(async (_a, _m, p) => {
    if (p.endsWith("/review")) return v;
    if (p.endsWith("/result-status")) return { messageId, result: { state: "available", agreement, resultDigest,
      attachedAt: 2, artifact, readOnly: true, accepted: false, workStarted: false } };
    if (p.endsWith("/result-open")) return { messageId, agreement, resultDigest, readOnly: true, resultAccepted: false, workStarted: false,
      artifact: { ...artifact, content: "Synthetic partner report" } };
    if (p.endsWith("/result-accept")) throw new Error("Fixture withheld request before Portal");
    if (p.endsWith("/result-decision")) return { messageId, decision: recorded instanceof Promise ? await recorded : recorded };
    throw new Error("Unexpected request");
  });
  const open = async () => {
    await click("Check for partner proposal"); await click("Check attached result"); await click("Open attached artifact");
  };
  await show(); await open();
  await click("Review result acceptance"); await click("Confirm result acceptance");
  await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm acceptance."));
  const writes = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-accept"));
  expect(writes()).toHaveLength(1);
  expect([...store.keys()]).toEqual([expect.stringMatching(/^fixture-ui-workspace:partner-result-approval:[a-f0-9]{64}$/)]);
  expect([...store.values()]).toEqual([{ v: 1, nonce: expect.any(String), resultDigest }]);
  await act(async () => render(null, root));
  await show(); await open();
  expect(topic()).toContain("Synthetic partner report");
  expect(button("Review result acceptance")).toBeUndefined();
  await vi.waitFor(() => expect(button("Check recorded approval")?.disabled).toBe(false));
  const check = mustButton("Check recorded approval");
  const workspace = context.workspace;
  const reads = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-decision"));
  try {
    await act(() => { context.workspace = "other-workspace"; check.click(); });
    expect(reads()).toHaveLength(0);
  } finally {
    context.workspace = workspace;
  }
  let finish: (() => void) | undefined;
  recorded = new Promise(resolve => {
    finish = () => resolve({ agreement, resultDigest, accepted: true, workStarted: false, acceptedAt: 2 });
  });
  await click("Check recorded approval");
  const release = finish;
  if (!release) throw new Error("Missing pending approval receipt");
  try {
    await act(async () => { context.workspace = "other-workspace"; release(); });
    await vi.waitFor(() => expect(button("Check recorded approval")?.disabled).toBe(false));
    expect(topic()).not.toContain("Result approval recorded for agreement revision 1.");
    expect(store.size).toBe(1);
  } finally {
    context.workspace = workspace;
  }
  recorded = null;
  await click("Check recorded approval");
  expect(topic()).toContain("No result approval is recorded. Nothing was submitted again.");
  expect(writes()).toHaveLength(1);
  recorded = { agreement, resultDigest: "b".repeat(64), accepted: true, workStarted: false, acceptedAt: 2 };
  await click("Check recorded approval");
  expect(topic()).toContain("Portal could not verify the result approval.");
  expect(store.size).toBe(1);
  // Waiting for an exact receipt; a fresh check can distinguish a mismatched result from no decision.
  recorded = null;
  await click("Check recorded approval");
  expect(topic()).toContain("No result approval is recorded.");
  // A late, exact receipt wins over explicitly dismissing a local check.
  recorded = { agreement, resultDigest, accepted: true, workStarted: false, acceptedAt: 2 };
  await click("Dismiss local approval check"); await click("Confirm local dismissal");
  await vi.waitFor(() => expect(topic()).toContain("Result approval recorded for agreement revision 1."));
  expect(store.size).toBe(0);
  expect(writes()).toHaveLength(1);
});

it.skipIf(!process.env.MINI_P69_APPROVAL_CASE)("recipient explicitly accepts one exact result and recovers the receipt", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE!;
  const origin = new URL(base);
  if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port) throw new Error("Disposable receiving Portal required");
  const appId = "dev.mini.portal";
  const binary = process.env.MINI_P69_HOST;
  const packageDigest = process.env.MINI_P69_PORTAL_SHA256;
  const workspaceId = process.env.MINI_P69_RECEIVER_WORKSPACE;
  if (binary) {
    expect(process.env.MINI_P69_HOST_SHA256).toMatch(/^[a-f0-9]{64}$/);
    expect(createHash("sha256").update(readFileSync(binary)).digest("hex")).toBe(process.env.MINI_P69_HOST_SHA256);
    expect(packageDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(workspaceId).toBeTruthy();
  }
  const host = binary ? await guardedHostFixture(binary, appId, (code, message, status, detail) =>
    new PortalError(code, message, status, detail)) : undefined;
  type Runtime = Awaited<ReturnType<NonNullable<typeof host>["open"]>>;
  let runtime: Runtime | undefined;
  let attachmentDigest: string | undefined;
  let account = "recipient";
  const active = { account, org: orgId, workspace: "" };
  const verify = async (r: Runtime) =>
    expect(await r.shell("GET", `/apps/${appId}`)).toMatchObject({ id: appId, enabled: true, firstParty: true, sha256: packageDigest });
  const marker = () => device.key
    ? device.kv ? device.kv.get(device.key, context.workspace) : store.get(`${context.workspace}:${device.key}`)
    : undefined;
  const reopen = async () => {
    await act(async () => render(null, root));
    const saved = await marker();
    expect(saved).toMatchObject({v: 1, nonce: expect.any(String), resultDigest: attachmentDigest});
    if (host && runtime) {
      const oldPid = runtime.pid;
      runtime = await host.restart();
      expect(runtime.pid).not.toBe(oldPid);
      expect((await runtime.shell("GET", "/contexts")).active).toMatchObject(active);
      await verify(runtime);
      device.kv = await runtime.appKv();
      expect(store.size).toBe(0);
    }
    expect(await marker()).toEqual(saved);
    await show(incoming, orgId, account);
  };
  const fetchPortal = (method: string, path: string, body: unknown) => runtime
    ? runtime.appRequest(method, `/portal/${active.account}${path}`, body)
    : receiver(base, method, path, body);
  const readDecisionOnly = () => fetchPortal("POST", `/orgs/${orgId}/partner-work-orders/received/result-decision`, {conversationId, messageId});
  try {
    if (host) {
      runtime = await host.open();
      const connected = await runtime.shell("POST", "/accounts", {
        portalUrl: origin.origin, email: process.env.MINI_P69_RECEIVER_EMAIL, password: process.env.MINI_P69_HOST_TEST_PASSWORD,
      });
      account = active.account = connected.id;
      active.workspace = `${account}/${workspaceId}`;
      await runtime.shell("PUT", "/contexts/active", active);
      const installed = await runtime.shell("POST", "/apps/install", {source: {kind: "catalog", from: "local", packageId: appId}, trustFirstParty: true});
      if (installed.status === "review") {
        await runtime.shell("POST", "/apps/install/confirm", {reviewId: installed.review.id,
          grants: installed.review.capabilities.filter((r: {id: string; autoGranted: boolean}) =>
            !r.autoGranted && ["storage.kv", "portal.api"].includes(r.id)).map((r: {id: string}) => r.id)});
      }
      await verify(runtime);
      context.workspace = active.workspace;
      device.kv = await runtime.appKv();
    }
    let withholdBeforeArrival = true;
    request.mockImplementation(async (_a, m, p, b) => {
      if (p.endsWith("/result-accept") && withholdBeforeArrival) throw new Error("Fixture withheld the original request");
      const response = await fetchPortal(m, p, b) as { result?: {resultDigest?: string} };
      if (p.endsWith("/result-status")) attachmentDigest = response.result?.resultDigest;
      if (p.endsWith("/result-accept")) throw new Error("Fixture discarded the successful approval reply");
      return response;
    });
    await show(incoming, orgId, account);
    await click("Check for partner proposal");
    await click("Check attached result");
    expect(button("Review result acceptance")).toBeUndefined();
    await click("Open attached artifact");
    await vi.waitFor(() => expect(topic()).toContain("Q3 plan"));
    await click("Review result acceptance");
    await click("Cancel");
    const writes = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-accept"));
    const opens = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-open")).length;
    expect(writes()).toHaveLength(0);
    await click("Review result acceptance");
    await click("Confirm result acceptance");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm acceptance."));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.[3]).toEqual({ conversationId, messageId, resultDigest: attachmentDigest });
    await reopen();
    await click("Check for partner proposal");
    await click("Check attached result");
    await click("Open attached artifact");
    expect(button("Review result acceptance")).toBeUndefined();
    const openedForReview = opens();
    await click("Check recorded approval");
    await vi.waitFor(() => expect(topic()).toContain("No result approval is recorded."));
    expect(writes()).toHaveLength(1);
    expect(await readDecisionOnly()).toMatchObject({messageId, decision: null});
    await click("Dismiss local approval check");
    await click("Confirm local dismissal");
    await vi.waitFor(() => expect(topic()).toContain("Local approval check dismissed. No approval was sent."));
    expect(writes()).toHaveLength(1);
    expect(await marker()).toBeUndefined();
    expect(opens()).toBe(openedForReview);
    expect(await readDecisionOnly()).toMatchObject({messageId, decision: null});
    // Only a fresh explicit approval after dismissal is allowed to write.
    withholdBeforeArrival = false;
    await click("Open attached artifact");
    await click("Review result acceptance");
    await click("Confirm result acceptance");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm acceptance."));
    await reopen(); await click("Check for partner proposal");
    await click("Check recorded approval");
    await vi.waitFor(() => expect(topic()).toContain("Result approval recorded for agreement revision 1."));
    expect(writes()).toHaveLength(2);
    expect(opens()).toBe(openedForReview + 1);
    await vi.waitFor(async () => expect(await marker()).toBeUndefined());
    expect(button("Review result acceptance")).toBeUndefined();
    await click("Close proposal review");
    await click("Check for partner proposal");
    await click("Check result approval");
    await vi.waitFor(() => expect(topic()).toContain("Result approval recorded for agreement revision 1."));
    expect(topic()).not.toContain("Q3 plan");
  } finally {
    render(null, root);
    await host?.close();
  }
}, 30_000);

it("keeps an unsent partner result change request when the recipient checks the attachment again", async () => {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = "d".repeat(64);
  const artifact = { title: "Original partner result", kind: "report", expiresAt: Date.now() + 60_000 };
  const draft = "Please add the restore check before handoff.";
  const statusReads = () => request.mock.calls.filter(([, , path]) => path.endsWith("/result-status"));
  request.mockImplementation(async (_a, _m, path) => {
    if (path.endsWith("/review")) return v;
    if (path.endsWith("/result-status")) return { messageId, result: { state: "available", agreement, resultDigest,
      attachedAt: 2, artifact, readOnly: true, accepted: false, workStarted: false } };
    if (path.endsWith("/result-open")) return { messageId, agreement, resultDigest, readOnly: true, resultAccepted: false,
      workStarted: false, artifact: { ...artifact, content: "Synthetic result evidence" } };
    throw new Error("Unexpected request");
  });
  await show();
  await click("Check for partner proposal"); await click("Check attached result"); await click("Open attached artifact");
  await click("Review change request");
  const check = mustButton("Check attached result");
  await act(() => {
    const input = textarea(root);
    input.value = draft;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    check.click();
  });
  expect(root.querySelector("textarea")?.value, "attached-result refresh must not erase the unsent feedback").toBe(draft);
  expect(topic()).toContain("Your unsent change request is still here.");
  expect(statusReads()).toHaveLength(1);
  await click("Cancel change request");
  expect(topic()).not.toContain("Your unsent change request is still here.");
  await click("Check attached result");
  await vi.waitFor(() => expect(statusReads()).toHaveLength(2));
  expect(root.querySelector("textarea")).toBeNull();
  expect(request.mock.calls.some(([, , path]) => path.endsWith("/result-request-changes") || path.endsWith("/result-accept"))).toBe(false);
  expect(store.size).toBe(0);
});

it.each(["matching change request", "approval recorded elsewhere"] as const)(
  "P125 checks a lost change reply after reopening: %s",
  async (recordedElsewhere) => {
    const v = verified(); v.proposal.accepted = true;
    const agreement = { revision: 1, digest: v.proposal.reviewDigest };
    const resultDigest = "d".repeat(64);
    const artifact = { title: "Original partner result", kind: "report", expiresAt: Date.now() + 60_000 };
    const note = "Please add the restore check.\nKeep the original acceptance criteria.";
    let change: unknown = null;
    let approved: unknown = null;
    const reads = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-change-status"));
    const writes = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-request-changes") || p.endsWith("/result-accept"));
    const opens = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-open"));
    request.mockImplementation(async (_a, _m, p) => {
      if (p.endsWith("/review")) return v;
      if (p.endsWith("/result-status")) return { messageId, result: { state: "available", agreement, resultDigest,
        attachedAt: 2, artifact, readOnly: true, accepted: false, workStarted: false } };
      if (p.endsWith("/result-open")) return { messageId, agreement, resultDigest, readOnly: true, resultAccepted: false,
        workStarted: false, artifact: { ...artifact, content: "Private result evidence" } };
      if (p.endsWith("/result-change-status")) return { messageId, changeRequest: change };
      if (p.endsWith("/result-decision")) return { messageId, decision: approved };
      if (p.endsWith("/result-request-changes")) throw new Error("The fixture withheld the reply");
      throw new Error("Unexpected request");
    });
    await show();
    await click("Check for partner proposal"); await click("Check attached result"); await click("Open attached artifact");
    await click("Review change request");
    const fillNote = async () => {
      const input = textarea(root);
      await act(async () => { input.value = note; input.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await fillNote();
    const staleSend = mustButton("Review and send changes");
    await act(() => { mustButton("Cancel change request").click(); staleSend.click(); });
    expect(button("Confirm change request")).toBeUndefined();
    expect(root.querySelector("textarea")).toBeNull();
    expect(reads()).toHaveLength(0);
    expect(writes()).toHaveLength(0);
    expect(store.size).toBe(0);
    await click("Review change request");
    await fillNote();
    await act(() => { mustButton("Review and send changes").click(); mustButton("Cancel change request").click(); });
    await click("Confirm change request");
    expect(reads()).toHaveLength(0);
    expect(writes()).toHaveLength(0);
    expect(store.size).toBe(0);
    await click("Review change request");
    await fillNote();
    await click("Review and send changes");
    expect(root.querySelector('fieldset[aria-label="Note to the sender"]')?.textContent).toBe(note);
    await click("Cancel");
    expect(reads()).toHaveLength(0);
    expect(writes()).toHaveLength(0);
    expect(store.size).toBe(0);
    await click("Review and send changes"); await click("Confirm change request");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm the change request."));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.[3]).toEqual({ conversationId, messageId, resultDigest, note });
    expect([...store.values()]).toEqual([{ v: 2, nonce: expect.any(String), resultDigest, noteDigest: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(JSON.stringify([...store.values()])).not.toContain(note);
    expect(JSON.stringify([...store.values()])).not.toContain("Private result evidence");
    expect(button("Review result acceptance")).toBeUndefined();
    await act(async () => render(null, root));
    await show(); await click("Check for partner proposal");
    expect(reads()).toHaveLength(1); expect(opens()).toHaveLength(1);
    if (recordedElsewhere === "matching change request") {
      change = { agreement, resultDigest, requestedAt: 5, note: "This is a different saved note.", workStarted: false };
      await click("Check recorded changes");
      await vi.waitFor(() => expect(topic()).toContain("Portal recorded a different change request."));
      expect(store.size).toBe(1);
      expect(topic()).not.toContain("This is a different saved note.");
      change = { agreement, resultDigest, requestedAt: 5, note, workStarted: false };
    } else {
      approved = { agreement, resultDigest, acceptedAt: 6, accepted: true, workStarted: false };
    }
    await click("Check recorded changes");
    if (recordedElsewhere === "matching change request") {
      await vi.waitFor(() => expect(topic()).toContain(note));
      expect(topic()).toContain("Change request recorded");
    } else {
      await vi.waitFor(() => expect(topic()).toContain("The result was approved instead."));
      expect(topic()).not.toContain(note);
      expect(topic()).not.toContain("Change request recorded");
    }
    expect(topic()).toContain("The recipient accepted these terms.");
    await vi.waitFor(() => expect(store.size).toBe(0));
    expect(reads().every(([, , , body]) => body.resultDigest === resultDigest && !("note" in body))).toBe(true);
    expect(writes()).toHaveLength(1);
    expect(opens()).toHaveLength(1);
  },
);

it.skipIf(!process.env.MINI_P125_INSTALLED_RECEIVER)("P125 installed recipient recovers the exact change request after Mini restarts", async () => {
  const base = new URL(process.env.MINI_P69_RECEIVER_BASE!);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw new Error("Disposable receiving Portal required");
  const binary = process.env.MINI_P69_HOST;
  const packageDigest = process.env.MINI_P69_PORTAL_SHA256;
  const workspaceId = process.env.MINI_P69_RECEIVER_WORKSPACE;
  const note = "Please add the restore check.\nKeep the original acceptance criteria.";
  const resultDigest = process.env.MINI_P125_RESULT_DIGEST;
  if (!binary || !workspaceId || !/^[a-f0-9]{64}$/.test(packageDigest ?? "") || !/^[a-f0-9]{64}$/.test(resultDigest ?? "") ||
      createHash("sha256").update(readFileSync(binary)).digest("hex") !== process.env.MINI_P69_HOST_SHA256) {
    throw new Error("Expected exact installed recipient fixture.");
  }
  const appId = "dev.mini.portal";
  const fixture = await guardedHostFixture(binary, appId, (code, message, status, detail) => new PortalError(code, message, status, detail));
  let runtime = await fixture.open();
  try {
    const { id: account } = await runtime.shell("POST", "/accounts", { portalUrl: base.origin,
      email: process.env.MINI_P69_RECEIVER_EMAIL, password: process.env.MINI_P69_HOST_TEST_PASSWORD });
    const active = { account, org: orgId, workspace: `${account}/${workspaceId}` };
    const installed = await runtime.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (installed.status === "review") {
      await runtime.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
        grants: installed.review.capabilities.filter((r: { id: string; autoGranted: boolean }) =>
          !r.autoGranted && ["storage.kv", "portal.api"].includes(r.id)).map((r: { id: string }) => r.id) });
    }
    await runtime.shell("PUT", "/contexts/active", active);
    const verifyApp = async () => expect(await runtime.shell("GET", `/apps/${appId}`))
      .toMatchObject({ id: appId, enabled: true, firstParty: true, sha256: packageDigest });
    await verifyApp();
    device.kv = await runtime.appKv();
    context.workspace = active.workspace;
    const readMarker = () => device.kv?.get(device.key!, active.workspace);
    let committed = false;
    request.mockImplementation(async (a, method, path, body) => {
      expect(a).toBe(account);
      const reply = await runtime.appRequest(method, `/portal/${account}${path}`, body);
      if (path.endsWith("/result-request-changes")) {
        expect(reply).toMatchObject({ messageId, changeRequest: { resultDigest, note, workStarted: false } });
        committed = true;
        throw new Error("Fixture withheld the committed change request reply");
      }
      return reply;
    });
    const callsTo = (name: string) => request.mock.calls.filter(([, , p]) => p.endsWith(`/${name}`));
    await show(incoming, orgId, account);
    await click("Check for partner proposal");
    await click("Check attached result");
    await click("Open attached artifact");
    await click("Review change request");
    const field = textarea(root);
    await act(async () => { field.value = note; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Review and send changes");
    expect(root.querySelector('[role="group"][aria-label="Note to the sender"]')?.textContent).toBe(note);
    await click("Confirm change request");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm the change request."));
    expect(committed).toBe(true);
    const saved = await readMarker();
    expect(saved).toEqual({ v: 2, nonce: expect.any(String), resultDigest, noteDigest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(JSON.stringify(saved)).not.toContain(note);
    expect(store.size).toBe(0);
    expect(callsTo("result-change-status")).toHaveLength(1);
    await act(async () => render(null, root));
    const firstPid = runtime.pid;
    runtime = await fixture.restart();
    expect(runtime.pid).not.toBe(firstPid);
    expect((await runtime.shell("GET", "/contexts")).active).toMatchObject(active);
    await verifyApp();
    device.kv = await runtime.appKv();
    expect(await readMarker()).toEqual(saved);
    await show(incoming, orgId, account);
    await click("Check for partner proposal");
    await vi.waitFor(() => expect(topic()).toContain("A previous change request is unconfirmed."));
    expect(callsTo("result-change-status")).toHaveLength(1);
    expect(topic()).not.toContain(note);
    await click("Check recorded changes");
    await vi.waitFor(() => expect(topic()).toContain("Change request recorded"));
    expect(topic()).toContain(note);
    await vi.waitFor(async () => expect(await readMarker()).toBeUndefined());
    expect(store.size).toBe(0);
    expect(callsTo("result-request-changes")).toHaveLength(1);
    expect(callsTo("result-open")).toHaveLength(1);
    expect(callsTo("result-accept")).toHaveLength(0);
    expect(callsTo("result-change-status")).toHaveLength(2);
    expect(callsTo("result-change-status")[1]?.[3]).toEqual({ conversationId, messageId, resultDigest });
  } finally {
    await act(async () => render(null, root));
    await fixture.close();
  }
}, 30_000);

it.each(["empty", "late request", "replaced marker"] as const)(
  "P125 rechecks both decisions before dismissing a local change check: %s",
  async outcome => {
    const v = verified(); v.proposal.accepted = true;
    const agreement = { revision: 1, digest: v.proposal.reviewDigest };
    const resultDigest = "c".repeat(64);
    const note = "Please include the build identifier.";
    const artifact = { title: "Fixture result", kind: "report", expiresAt: Date.now() + 60_000 };
    let saved: unknown = null, offline = false;
    request.mockImplementation(async (_a, _m, p) => {
      if (p.endsWith("/review")) return v;
      if (p.endsWith("/result-status")) return { messageId, result: { state: "available", agreement, resultDigest,
        attachedAt: 2, artifact, readOnly: true, accepted: false, workStarted: false } };
      if (p.endsWith("/result-open")) return { messageId, agreement, resultDigest, readOnly: true, resultAccepted: false,
        workStarted: false, artifact: { ...artifact, content: "Fixture result content" } };
      if (p.endsWith("/result-change-status")) return { messageId, changeRequest: saved };
      if (p.endsWith("/result-decision")) {
        if (offline) throw new Error("Approval lookup offline");
        return { messageId, decision: null };
      }
      if (p.endsWith("/result-request-changes")) throw new Error("Fixture withheld submission");
      throw new Error("Unexpected request");
    });
    const calls = (suffix: string) => request.mock.calls.filter(([, , p]) => p.endsWith(suffix));
    await show();
    await click("Check for partner proposal"); await click("Check attached result"); await click("Open attached artifact");
    await click("Review change request");
    const input = textarea(root);
    await act(async () => { input.value = note; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Review and send changes"); await click("Confirm change request");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm the change request."));
    const key = [...store.keys()][0]!;
    const pending = store.get(key) as Record<string, unknown>;
    expect(pending).toMatchObject({ v: 2, resultDigest });
    expect(button("Dismiss local change check")).toBeUndefined();
    await click("Check recorded changes");
    await click("Dismiss local change check"); await click("Cancel");
    expect(store.get(key)).toEqual(pending);
    expect(calls("/result-change-status")).toHaveLength(2);
    expect(calls("/result-decision")).toHaveLength(1);
    if (outcome === "empty") {
      await click("Dismiss local change check");
      offline = true;
      await click("Confirm local change dismissal");
      await vi.waitFor(() => expect(topic()).toContain("Portal could not verify the change request."));
      expect(store.get(key)).toEqual(pending);
      expect(button("Dismiss local change check")).toBeUndefined();
      offline = false;
      await click("Check recorded changes");
    }
    await click("Dismiss local change check");
    if (outcome === "late request") saved = { agreement, resultDigest, requestedAt: 5, note, workStarted: false };
    const replacement = { ...pending, nonce: "12345678-abcd-abcd-abcd-123456789000" };
    if (outcome === "replaced marker") store.set(key, replacement);
    const beforeReads = calls("/result-change-status").length, beforeApprovals = calls("/result-decision").length;
    await click("Confirm local change dismissal");
    if (outcome === "late request") {
      await vi.waitFor(() => expect(topic()).toContain("Change request recorded"));
      expect(topic()).toContain(note);
      expect(topic()).not.toContain("Local check dismissed.");
      await vi.waitFor(() => expect(store.has(key)).toBe(false));
    } else if (outcome === "replaced marker") {
      await vi.waitFor(() => expect(topic()).toContain("The local change check changed."));
      expect(store.get(key)).toEqual(replacement);
    } else {
      await vi.waitFor(() => expect(topic()).toContain("Local check dismissed. No change request was sent again."));
      expect(store.has(key)).toBe(false);
      expect(button("Review change request")).toBeUndefined();
      expect(button("Open attached artifact")).toBeDefined();
    }
    expect(calls("/result-change-status")).toHaveLength(beforeReads + 1);
    expect(calls("/result-decision")).toHaveLength(beforeApprovals + (outcome === "late request" ? 0 : 1));
    expect(calls("/result-request-changes")).toHaveLength(1);
    expect(calls("/result-open")).toHaveLength(1);
    expect(calls("/result-accept")).toHaveLength(0);
  },
);

it("P126 recipient recovers the exact revised approval after Mini restarts", async () => {
  const installed = process.env.MINI_P126_INSTALLED_APPROVAL === "1";
  const binary = process.env.MINI_P69_HOST;
  const packageDigest = process.env.MINI_P69_PORTAL_SHA256;
  const workspaceId = process.env.MINI_P69_RECEIVER_WORKSPACE;
  const resultDigest = process.env.MINI_P126_RESULT_DIGEST ?? "d".repeat(64);
  const appId = "dev.mini.portal";
  const fake = verified(); fake.proposal.accepted = true;
  const agreement = { revision: 1, digest: fake.proposal.reviewDigest };
  const artifact = { title: "Launch packet", kind: "report", expiresAt: Date.now() + 60_000 };
  let account = "recipient", publishedAt: number | undefined, committed = false;
  let badReceipt = !installed;
  const marker = () => device.key
    ? device.kv ? device.kv.get(device.key, context.workspace) : store.get(`${context.workspace}:${device.key}`) : undefined;
  const base = installed ? new URL(process.env.MINI_P69_RECEIVER_BASE!) : undefined;
  if (installed && (!base || base.protocol !== "http:" || base.hostname !== "127.0.0.1" ||
      !binary || !workspaceId || !/^[a-f0-9]{64}$/.test(packageDigest ?? "") ||
      createHash("sha256").update(readFileSync(binary)).digest("hex") !== process.env.MINI_P69_HOST_SHA256)) {
    throw new Error("Exact installed revision fixture required.");
  }
  const fixture = installed && binary ? await guardedHostFixture(binary, appId,
    (code, message, status, detail) => new PortalError(code, message, status, detail)) : undefined;
  let runtime = await fixture?.open();
  const pending = (version: number, digest = resultDigest) => ({
    messageId, version, agreement, resultDigest: digest, approval: { acceptedAt: 10, workStarted: false },
  });
  try {
    if (runtime && base) {
      ({ id: account } = await runtime.shell("POST", "/accounts", { portalUrl: base.origin,
        email: process.env.MINI_P69_RECEIVER_EMAIL, password: process.env.MINI_P69_HOST_TEST_PASSWORD }));
      context.workspace = `${account}/${workspaceId}`;
      const added = await runtime.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
      if (added.status === "review") {
        await runtime.shell("POST", "/apps/install/confirm", { reviewId: added.review.id,
          grants: added.review.capabilities.filter((r: { id: string; autoGranted: boolean }) =>
            !r.autoGranted && ["storage.kv", "portal.api"].includes(r.id)).map((r: { id: string }) => r.id) });
      }
      await runtime.shell("PUT", "/contexts/active", { account, org: orgId, workspace: context.workspace });
      expect(await runtime.shell("GET", `/apps/${appId}`)).toMatchObject({ id: appId, enabled: true, firstParty: true, sha256: packageDigest });
      device.kv = await runtime.appKv();
    }
    request.mockImplementation(async (a, m, p, b) => {
      expect(a).toBe(account);
      let reply: any;
      if (runtime) reply = await runtime.appRequest(m, `/portal/${account}${p}`, b);
      else if (p.endsWith("/review")) reply = fake;
      else if (p.endsWith("/counter-status")) reply = { messageId, counter: null };
      else if (p.endsWith("/result-status")) reply = { messageId, result: { state: "unavailable" } };
      else if (p.endsWith("/result-versions")) reply = { messageId, protocolVersion: 2, current: {
        version: 2, resultDigest, agreement, attachedAt: 4, reviewState: "awaitingReview", available: true, artifact,
      } };
      else if (p.endsWith("/result-version-open")) reply = { messageId, version: 2, agreement, resultDigest,
        readOnly: true, resultAccepted: false, workStarted: false, artifact: { ...artifact, content: "Only the new fixture recovery evidence" } };
      else if (p.endsWith("/result-version-approve")) reply = pending(2);
      else if (p.endsWith("/result-version-approval")) {
        reply = badReceipt ? pending(1, "c".repeat(64)) : pending(2);
        badReceipt = false;
      } else throw new Error("Unexpected revision approval request");
      if (p.endsWith("/result-versions")) publishedAt = reply.current.attachedAt;
      if (p.endsWith("/result-version-approve")) {
        expect(reply).toMatchObject({ messageId, version: 2, resultDigest, approval: { acceptedAt: expect.any(Number), workStarted: false } });
        expect(await marker()).toMatchObject({ version: 2, resultDigest, publishedAt, nonce: expect.any(String) });
        committed = true;
        throw new Error("Fixture withheld the committed revision approval");
      }
      return reply;
    });
    const calls = (name: string) => request.mock.calls.filter(([, , p]) => p.endsWith(`/${name}`));
    await show(incoming, orgId, account);
    await click("Check for partner proposal"); await click("Check attached result");
    expect(button("Review revised result approval")).toBeUndefined();
    await click("Open revised artifact");
    await click("Review revised result approval"); await click("Cancel");
    expect(calls("result-version-approve")).toHaveLength(0);
    await click("Review revised result approval"); await click("Confirm revised result approval");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm revised result approval."));
    expect(committed).toBe(true);
    const exact = { conversationId, messageId, version: 2, resultDigest };
    expect(calls("result-version-approve").map(c => c[3])).toEqual([exact]);
    const saved = await marker();
    expect(Object.keys(saved as object).sort()).toEqual(["nonce", "publishedAt", "resultDigest", "version"]);
    await act(async () => render(null, root));
    if (runtime && fixture) {
      const pid = runtime.pid;
      runtime = await fixture.restart();
      expect(runtime.pid).not.toBe(pid);
      expect((await runtime.shell("GET", "/contexts")).active).toMatchObject({ account, org: orgId, workspace: context.workspace });
      device.kv = await runtime.appKv();
    }
    expect(await marker()).toEqual(saved);
    await show(incoming, orgId, account);
    await click("Check for partner proposal");
    await vi.waitFor(() => expect(topic()).toContain("A previous approval for version 2 is unconfirmed."));
    expect(calls("result-version-approval")).toHaveLength(0);
    if (!installed) {
      await click("Check revised result approval");
      await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm revised result approval."));
      expect(await marker()).toEqual(saved);
    }
    await click("Check revised result approval");
    await vi.waitFor(() => expect(topic()).toContain("Version 2 approval recorded"));
    await vi.waitFor(async () => expect(await marker()).toBeUndefined());
    expect(calls("result-version-approval").map(c => c[3])).toEqual(installed ? [exact] : [exact, exact]);
    for (const route of ["result-version-open", "result-version-approve"]) expect(calls(route)).toHaveLength(1);
    for (const route of ["result-open", "result-accept", "result-request-changes"]) expect(calls(route)).toHaveLength(0);
    expect(topic()).not.toContain("Only the new fixture recovery evidence");
    if (installed) expect(store.size).toBe(0);
  } finally {
    await fixture?.close();
  }
});

it("P126 keeps original feedback readable after revocation without reopening the artifact", async () => {
  const base = process.env.MINI_P69_RECEIVER_BASE;
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const resultDigest = process.env.MINI_P126_RESULT_DIGEST ?? "d".repeat(64);
  const note = "Please add the restore check.";
  let count = 0;
  let release!: (value: unknown) => void;
  const feedback = (original = "c".repeat(64), newDigest = resultDigest) => ({
    messageId, version: 2, resultDigest: newDigest,
    original: { agreement, resultDigest: original, requestedAt: 2, note, workStarted: false },
  });
  request.mockImplementation(async (_a, m, p, b) => {
    expect(m).toBe("POST");
    if (base) return receiver(base, m, p, b);
    if (p.endsWith("/review")) return v;
    if (p.endsWith("/counter-status")) return { messageId, counter: null };
    if (p.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
    if (p.endsWith("/result-versions")) return { messageId, protocolVersion: 2, current: {
      version: 2, agreement, resultDigest, attachedAt: 3, reviewState: "approved", available: false, artifact: null,
    } };
    if (p.endsWith("/result-original-feedback")) {
      count++;
      if (count <= 2) return new Promise(resolve => { release = resolve; });
      if (count === 3) return feedback("c".repeat(64), "e".repeat(64));
      if (count === 4) return feedback(resultDigest);
      return feedback();
    }
    throw new Error("Unexpected request while reading original feedback");
  });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("This revised artifact is no longer available."));
  expect(topic()).toContain("Approval recorded for this revision.");
  expect(topic()).not.toContain(note);
  const reports = () => request.mock.calls.filter(([, , p]) => p.endsWith("/result-original-feedback"));
  expect(reports()).toHaveLength(0);
  if (!base) {
    const stale = mustButton("Read original feedback");
    const workspace = context.workspace;
    try {
      await act(() => { context.workspace = "different-workspace"; stale.click(); });
      expect(reports()).toHaveLength(0);
      expect(topic()).not.toContain(note);
    } finally {
      context.workspace = workspace;
    }
    await act(() => { mustButton("Close result details").click(); stale.click(); });
    expect(reports()).toHaveLength(0);
    expect(topic()).not.toContain(note);
    await click("Check attached result");
    await click("Read original feedback");
    await click("Close result details");
    await click("Check attached result");
    await act(async () => release(feedback()));
    expect(topic()).not.toContain(note);
    await click("Read original feedback");
    try {
      await act(async () => { context.workspace = "different-workspace"; release(feedback()); });
      await vi.waitFor(() => expect(button("Read original feedback")).toBeUndefined());
      expect(topic()).not.toContain(note);
    } finally {
      context.workspace = workspace;
    }
    await click("Check attached result");
    for (let i = 0; i < 2; i++) {
      await click("Read original feedback");
      await vi.waitFor(() => expect(topic()).toContain("Portal could not verify the original result feedback."));
      expect(topic()).not.toContain(note);
    }
  }
  await click("Read original feedback");
  await vi.waitFor(() => expect(topic()).toContain("Original feedback · Version 1"));
  expect(topic()).toContain(note);
  expect(topic()).toContain("Approval recorded for this revision.");
  expect(topic()).not.toContain("Launch packet");
  expect(reports().map(c => c[3])).toEqual(Array.from({ length: base ? 1 : 5 }, () => ({
    conversationId, messageId, version: 2, resultDigest,
  })));
  expect(request.mock.calls.filter(([, , p]) => /open$|accept$|approve$|request-changes$/.test(p))).toHaveLength(0);
  await click("Close result details");
  expect(topic()).not.toContain(note);
});

it.each(["empty", "late approval", "new local marker", "offline"] as const)(
  "P126 rechecks before dismissing a local revised approval: %s",
  async outcome => {
    const v = verified(); v.proposal.accepted = true;
    const agreement = { revision: 1, digest: v.proposal.reviewDigest };
    const resultDigest = "d".repeat(64);
    const artifact = { title: "Launch packet", kind: "report", expiresAt: Date.now() + 60_000 };
    let reads = 0;
    let alternate: unknown;
    const stored = () => store.entries().next().value;
    request.mockImplementation(async (_a, m, p, body) => {
      expect(m).toBe("POST");
      if (p.endsWith("/review")) return v;
      if (p.endsWith("/counter-status")) return { messageId, counter: null };
      if (p.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
      if (p.endsWith("/result-versions")) return { messageId, protocolVersion: 2, current: {
        version: 2, resultDigest, agreement, attachedAt: 5, reviewState: "awaitingReview", available: true, artifact,
      } };
      if (p.endsWith("/result-version-open")) return { messageId, version: 2, agreement, resultDigest,
        readOnly: true, resultAccepted: false, workStarted: false, artifact: { ...artifact, content: "Private revision bytes" } };
      if (p.endsWith("/result-version-approve")) throw new Error("Fixture dropped the request before delivery");
      if (p.endsWith("/result-version-approval")) {
        expect(body).toEqual({ conversationId, messageId, version: 2, resultDigest });
        const read = ++reads;
        if (read === 2 && outcome === "offline") throw new Error("Fixture is offline");
        if (read === 2 && outcome === "new local marker") {
          const [key, row] = stored()!;
          alternate = { ...(row as object), nonce: "10000000-0000-4000-8000-000000000000" };
          store.set(key, alternate);
        }
        return { messageId, version: 2, agreement, resultDigest,
          approval: read === 2 && outcome === "late approval" ? { acceptedAt: 6, workStarted: false } : null };
      }
      throw new Error("Unexpected local dismissal route");
    });
    await show();
    await click("Check for partner proposal"); await click("Check attached result"); await click("Open revised artifact");
    await click("Review revised result approval"); await click("Confirm revised result approval");
    await vi.waitFor(() => expect(topic()).toContain("Portal did not confirm revised result approval."));
    const original = stored()?.[1];
    expect(original).toMatchObject({version: 2, resultDigest, publishedAt: 5});
    expect(button("Dismiss local revision approval check")).toBeUndefined();
    await click("Check revised result approval");
    await click("Dismiss local revision approval check"); await click("Cancel");
    expect(reads).toBe(1);
    expect(stored()?.[1]).toEqual(original);
    await click("Dismiss local revision approval check"); await click("Confirm local revision dismissal");
    const messages = {
      "empty": "Local revision approval check dismissed.",
      "late approval": "Version 2 approval recorded",
      "new local marker": "The local revision approval check changed.",
      "offline": "Portal did not confirm revised result approval.",
    };
    await vi.waitFor(() => expect(topic()).toContain(messages[outcome]));
    if (outcome === "empty" || outcome === "late approval") {
      await vi.waitFor(() => expect(stored()).toBeUndefined());
    } else {
      expect(stored()?.[1]).toEqual(outcome === "new local marker" ? alternate : original);
      expect(button("Check revised result approval")).toBeTruthy();
    }
    expect(request.mock.calls.filter(([, , p]) => p.endsWith("/result-version-approve"))).toHaveLength(1);
    expect(reads).toBe(2);
    expect(button("Review revised result approval")).toBeUndefined();
    if (outcome === "empty") {
      expect(topic()).not.toContain("Private revision bytes");
      await click("Open revised artifact");
      await vi.waitFor(() => expect(button("Review revised result approval")).toBeTruthy());
    }
  },
);

it("does not claim a partner artifact is gone while its revised status cannot be checked", async () => {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const artifact = { title: "Recovered revised fixture", kind: "report", expiresAt: Date.now() + 60_000 };
  let fail = true;
  request.mockImplementation(async (_account, _method, path) => {
    if (path.endsWith("/review")) return v;
    if (path.endsWith("/counter-status")) return { messageId, counter: null };
    if (path.endsWith("/result-status")) return { messageId, result: { state: "unavailable" } };
    if (path.endsWith("/result-versions")) {
      if (fail) { fail = false; throw { status: 503, code: "upstream_error", message: "Fixture temporarily unavailable" }; }
      return { messageId, protocolVersion: 2, current: {
        version: 2, resultDigest: "d".repeat(64), agreement, attachedAt: 1,
        reviewState: "awaitingReview", available: true, artifact,
      } };
    }
    throw new Error("Unexpected partner result action");
  });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("Portal could not verify the current revised result."));
  expect(topic()).not.toContain("The attached result is no longer available.");
  expect(button("Open revised artifact")).toBeUndefined();
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain("Recovered revised fixture"));
  expect(request.mock.calls.filter(([, , path]) => path.endsWith("/result-versions"))).toHaveLength(2);
  expect(request.mock.calls.some(([, , path]) => /result-version-open|approval|feedback/.test(path))).toBe(false);
});

it("blocks old partner artifact controls when the workspace changes before repaint", async () => {
  const v = verified(); v.proposal.accepted = true;
  const agreement = { revision: 1, digest: v.proposal.reviewDigest };
  const artifact = { title: "Original workspace fixture", kind: "report", expiresAt: Date.now() + 60_000 };
  const resultDigest = "c".repeat(64);
  request.mockImplementation(async (_account, _method, path) => {
    if (path.endsWith("/review")) return v;
    if (path.endsWith("/counter-status")) return { messageId, counter: null };
    if (path.endsWith("/result-status")) return { messageId, result: {
      state: "available", agreement, resultDigest, attachedAt: 1, artifact, readOnly: true, accepted: false, workStarted: false,
    } };
    if (path.endsWith("/result-open")) return {
      messageId, agreement, resultDigest, readOnly: true, resultAccepted: false, workStarted: false, artifact: { ...artifact, content: "Exact fixture bytes" },
    };
    throw new Error("Unexpected partner result action");
  });
  await show();
  await click("Check for partner proposal");
  await click("Check attached result");
  await vi.waitFor(() => expect(topic()).toContain(artifact.title));
  const open = mustButton("Open attached artifact");
  const check = mustButton("Check attached result");
  const before = request.mock.calls.length;
  const original = context.workspace;
  try {
    await act(() => { context.workspace = "different-workspace"; open.click(); check.click(); });
    expect(request.mock.calls).toHaveLength(before);
    expect(topic()).not.toContain("Exact fixture bytes");
  } finally { context.workspace = original; }
  await click("Open attached artifact");
  await vi.waitFor(() => expect(topic()).toContain("Exact fixture bytes"));
  expect(request.mock.calls.slice(before).map(([, , path]) => path.split("/").at(-1))).toEqual(["result-open"]);
});

it.each(["unchanged", "different"] as const)("retires an unsent counteroffer preview after rechecking the proposal: %s", async basis => {
  const original = verified();
  const next = basis === "unchanged" ? original : {
    ...original, proposal: { ...original.proposal, reviewDigest: "b".repeat(64), objective: "Review the new milestone" },
  };
  let reads = 0;
  let release!: (result: typeof original) => void;
  const held = new Promise<typeof original>(resolve => { release = resolve; });
  request.mockImplementation(async (_a, _method, path) => {
    if (path.endsWith("counter-status")) return { messageId, counter: null };
    if (path.endsWith("/received/review")) {
      if (++reads === 1) return original;
      if (reads === 2) throw new Error("Temporary verification failure");
      return held;
    }
    throw new Error("Unexpected operation");
  });
  const counterWrites = () => request.mock.calls.filter(([, , path]) => path.endsWith("/received/counter"));
  const objective = () => {
    const label = [...root.querySelectorAll("label")].find(l => l.textContent === "Revised objective");
    return label && document.getElementById(label.htmlFor) as HTMLTextAreaElement | null;
  };
  try {
    await show();
    await click("Check for partner proposal");
    await click("Draft counteroffer");
    await act(async () => {
      const input = objective();
      expect(input).toBeTruthy();
      if (input) {
        input.value = "My private revision";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await click("Preview counteroffer");
    const previousConfirm = mustButton("Confirm counteroffer");
    const previousPreview = mustButton("Preview counteroffer");
    await act(async () => { mustButton("Check for partner proposal").click(); previousConfirm.click(); });
    await vi.waitFor(() => expect(topic()).toContain("Portal could not verify the proposal right now"));
    await click("Check for partner proposal");
    await vi.waitFor(() => expect(reads).toBe(3));
    await act(async () => { release(next); });
    await vi.waitFor(() => expect(topic()).toContain("Verified partner proposal"));
    await act(async () => { previousPreview.click(); previousConfirm.click(); });
    expect(counterWrites()).toHaveLength(0);
    expect(button("Confirm counteroffer")).toBeUndefined();
    if (basis === "unchanged") {
      expect(objective()?.value).toBe("My private revision");
      await click("Preview counteroffer");
      expect(button("Confirm counteroffer")).toBeDefined();
    } else {
      expect(objective()).toBeFalsy();
      expect(topic()).toContain("Review the new milestone");
      await click("Draft counteroffer");
      expect(objective()?.value).toBe("Review the new milestone");
    }
    expect(counterWrites()).toHaveLength(0);
    expect(request.mock.calls.every(([, , path]) => path.endsWith("/review") || path.endsWith("/counter-status"))).toBe(true);
  } finally { release(next); }
});
