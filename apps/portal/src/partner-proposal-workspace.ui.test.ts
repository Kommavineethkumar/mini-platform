// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Address, ChatMessage } from "@mini/types";
import { ConfirmHost } from "./kitx";
import { ReceivedPartnerProposal } from "./sections/ReceivedPartnerProposal";

const fx = vi.hoisted(() => ({ context: { workspace: "original-workspace" }, request: vi.fn() }));
vi.mock("./host", async orig => ({ ...await orig<typeof import("./host")>(), mini: { context: fx.context, portal: { request: fx.request } } }));
vi.mock("./session", () => ({ useSession: () => ({ account: "fixture", org: { id: "fixture-org" }, me: { user: { id: "receiver" } } }) }));
const find = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
const click = async (label: string) => {
  await vi.waitFor(() => expect(find(label)?.disabled).toBe(false));
  await act(() => find(label)?.click());
};

it.each([true, false])("accepts terms only from the workspace where the user reviewed them (switched: %s)", async switched => {
  const root = document.body.appendChild(document.createElement("div"));
  const digest = "a".repeat(64), message = "msg", conversation = "thread", origin = "fixture.invalid";
  const proposal = { origin, message: "remote-original", recipient: "user:receiver@here.invalid", objective: "Review the delivery",
    acceptanceCondition: "Provide two notes", readOnly: true, accepted: false, reviewDigest: digest };
  const dm = { id: message, conversation, from: `user:sender@${origin}`, origin, body: "Synthetic terms", seq: 1, mentions: [], hops: 0, at: 1 } as ChatMessage;
  fx.request.mockImplementation(async (_account: string, _method: string, path: string) => {
    if (path.endsWith("/review")) return { messageId: message, proposal };
    if (path.endsWith("/counter-status")) return { messageId: message, counter: null };
    if (path.endsWith("/accept")) return { messageId: message, agreement: { ...proposal, accepted: true, acceptedAt: 2, workStarted: false } };
    throw new Error("Unexpected proposal request");
  });
  try {
    await act(() => render([h(ReceivedPartnerProposal, { message: dm, conversationId: conversation, kind: "dm", me: "user:receiver" as Address }), h(ConfirmHost, {})], root));
    await click("Check for partner proposal");
    await click("Review acceptance");
    if (switched) fx.context.workspace = "different-workspace";
    await click("Confirm acceptance");
    const writes = fx.request.mock.calls.filter(([, , path]) => path.endsWith("/accept"));
    if (switched) {
      expect(writes).toHaveLength(0);
      expect(root.textContent).not.toContain("Acceptance recorded.");
    } else {
      expect(writes).toEqual([["fixture", "POST", "/orgs/fixture-org/partner-work-orders/received/accept", {
        conversationId: conversation, messageId: message, reviewDigest: digest,
      }]]);
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
    fx.context.workspace = "original-workspace";
    fx.request.mockReset();
  }
});
