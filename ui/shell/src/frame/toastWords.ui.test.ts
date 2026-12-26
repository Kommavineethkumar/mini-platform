// @vitest-environment happy-dom
// A request that would write or send words (an agent asking everyone a poll) shows them on its toast beside "Allow once",
// since the yes there is to those words. Words too long to stand whole are read on the full card: the toast offers Review.
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import type { ApprovalRequest } from "@mini/types";
import { layout, pendingRequests } from "../state/store";
import { requestToasts } from "./Overlays";
import { must } from "../testSupport";

const POLL = "Which day for the demo?\n1. Monday\n2. Tuesday\n3. Thursday\nEach person can pick several.";
const ask = (preview?: { kind: "text" | "command"; text: string; more?: number }): ApprovalRequest => ({
  id: "req_w", kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, appId: "dev.mini.platform", action: "platform.team.poll.ask.v1",
  summary: "Ask everyone a poll", risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  detail: { card: {
    v: 1, kind: "other", risk: "medium", title: "Ask everyone a poll", what: { text: "Ask everyone a poll", source: "app" }, where: { text: "Platform tools", source: "mini" },
    cost: { text: "Free", source: "app" }, undo: { text: "Partly undoable", state: "partly", source: "app" }, ...(preview ? { preview } : {}),
    offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }],
    flags: [], routedTo: "user", expiresAt: Date.now() + 600_000,
  } },
} as unknown as ApprovalRequest);
const shown = (r: ApprovalRequest, tide = false) => {
  pendingRequests.value = [r];
  const t = must(requestToasts(tide, Date.now(), tide)[0], "toast");
  const at = document.createElement("div");
  render(h("div", null, t.detail), at);
  return { words: at.querySelector("[data-toast-words]")?.textContent ?? null, buttons: (t.actions ?? []).map((a) => a.label) };
};

beforeEach(() => { layout.value = { ...layout.value, items: [] }; });
afterEach(() => { pendingRequests.value = []; });

it("shows the words a yes would send, beside the yes", () => {
  for (const tide of [false, true]) {
    const t = shown(ask({ kind: "text", text: POLL }), tide);
    expect(t.words).toBe(POLL);
    expect(t.buttons).toEqual(expect.arrayContaining(["Don't allow", "Allow once"]));
  }
});

it("offers Review when the words do not fit or some were left out", () => {
  for (const preview of [{ kind: "text" as const, text: "A long note. ".repeat(60) }, { kind: "text" as const, text: POLL, more: 40 }]) {
    const t = shown(ask(preview));
    expect(t.words).toBeNull();
    expect(t.buttons).toEqual(["Review"]);
  }
});

it("stays as it was for a request with no words", () => {
  expect(shown(ask())).toEqual({ words: null, buttons: ["Don't allow", "Allow once"] });
});

it("says why an app asks for its own access, in its words, and leaves the yes to the card, where how long is chosen", () => {
  const r = ask();
  const why = "Files says: “To show the files in this workspace's folder”";
  (r.detail.card as Record<string, unknown>).because = { by: "app", text: why };
  for (const tide of [false, true]) {
    pendingRequests.value = [r];
    const t = must(requestToasts(tide, Date.now(), tide)[0], "toast");
    const at = document.createElement("div");
    render(h("div", null, t.detail), at);
    expect(at.querySelector("[data-toast-why]")?.textContent).toBe(why);
    expect((t.actions ?? []).map((a) => a.label)).toContain("Review");
    expect((t.actions ?? []).map((a) => a.label)).not.toContain("Allow once");
  }
});
