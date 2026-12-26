import { describe, expect, it } from "vitest";
import type { ApprovalRequest, ContextsTree, OrgNotification } from "@mini/types";
import type { AgentGroup } from "./agentAttentionLogic";
import { group, toItems, workKey } from "./inboxLogic";
import { gatherNeeds, readNeedsAsk, type NeedsInput } from "./needsYou";
import type { SbEntry } from "./sidebarModel";

const NOW = 10_000_000;
const tree = { local: [], active: { workspace: "x" }, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [] }] }] } as ContextsTree;
const note = (id: string, kind: string, createdAt: number, more: object = {}) => ({ id, kind, createdAt, readAt: null, sender: "Ana", workspaceId: null, projectId: null, title: id, body: "hi", ...more }) as unknown as OrgNotification;
const request = (id: string, createdAt: number, more: object = {}) => ({ id, kind: "action", status: "pending", actor: { kind: "agent", appId: "dev.mini.agent", runId: `run-${id}` }, summary: id, createdAt, expiresAt: NOW + 60_000, ...more }) as unknown as ApprovalRequest;
const row = (id: string, kind: string, state: object, more: object = {}) => ({ appId: "dev.mini.agent", id, kind, title: id, state, ...more }) as unknown as SbEntry;
const input = (over: Partial<NeedsInput> & { notes?: OrgNotification[] } = {}): NeedsInput => {
  const { notes = [], ...rest } = over, items = toItems("a", "o", "Acme", notes);
  return { requests: [], entries: [], agents: [], inbox: group(tree, items, NOW), counted: new Set(items.map(workKey)), went: null, now: NOW, ...rest };
};
const ids = (i: NeedsInput, ask: Parameters<typeof gatherNeeds>[1] = "needs") => gatherNeeds(i, ask).map((n) => (n.kind === "note" ? n.view.item.note.id : n.kind === "request" ? n.request.id : n.kind === "row" ? n.entry.id : n.id));

describe("the words that ask what waits", () => {
  it.each([
    ["what needs me", "needs"], ["What needs me?", "needs"], ["needs me", "needs"], ["waiting for me", "needs"], ["what's waiting for me", "needs"], ["what’s waiting on me?", "needs"], ["who needs my answer", "needs"], ["anything that needs my attention", "needs"],
    ["inbox", "inbox"], ["my inbox", "inbox"], ["unread", "unread"], ["unread messages", "unread"], ["approvals", "asks"], ["pending approvals", "asks"], ["requests", "asks"], ["mentions", "mentions"], ["who mentioned me", "mentions"],
  ])("%s", (typed, ask) => expect(readNeedsAsk(typed)).toBe(ask));
  it.each(["", "needs", "me", "inbox zero", "open inbox", "requests for budget", "what needs to be done", "waiting for Sam", "unread articles", "mention", "approve"])("a search stays one: %s", (typed) => expect(readNeedsAsk(typed)).toBeNull());
});

describe("what waits", () => {
  it("puts the most pressing first: requests, what asks, what was given, what stopped, news, what finished", () => {
    const i = input({
      notes: [note("said", "message", 900, { conversationId: "c1", messageId: "m" }), note("given", "task_assigned", 100, { taskId: "t1", assignee: "user:u" })],
      requests: [request("new", 500), request("old", 400)],
      entries: [row("chat", "chat", { unread: true }), row("term", "session", { agent: true, unread: true, asks: true }, { appId: "dev.mini.terminal" }), row("run:x", "run", { unread: true })],
      went: { text: "Call mum", at: 300 },
    });
    expect(ids(i)).toEqual(["old", "new", "term", "given", "reminder", "run:x", "said", "chat"]);
    expect(ids(i, "asks")).toEqual(["old", "new", "term"]);
    expect(ids(i, "mentions")).toEqual(["said"]);
    expect(ids(i, "unread")).toEqual(["given", "said", "chat"]);
  });
  it("leaves out what is private, answered, lapsed or read", () => {
    const i = input({
      notes: [note("read", "message", 1, { conversationId: "c", messageId: "m", readAt: 2 })],
      requests: [request("gone", 1, { expiresAt: NOW - 1 }), request("done", 1, { status: "approved" })],
      entries: [row("secret", "chat", { unread: true }, { private: true }), row("hidden", "chat", { unread: true }, { redacted: true })],
    });
    expect(ids(i)).toEqual([]);
  });
  it("counts news as the bell does, and lists all of it when the inbox is asked for", () => {
    const i = { ...input({ notes: [note("said", "message", 9, { conversationId: "c1", messageId: "m" })] }), counted: new Set<string>() };
    expect([ids(i), ids(i, "inbox"), ids(i, "unread")]).toEqual([[], ["said"], ["said"]]);
  });
  it("says one agent's need once, whichever part of Mini tells of it", () => {
    const agents: AgentGroup[] = [
      { id: "needs", label: "", rows: [{ key: "request/r", group: "needs", appId: "dev.mini.agent", who: "Agent", text: "r", at: 1, requestId: "r", deniable: true, label: "" }, { key: "app/x", group: "needs", appId: "dev.other.agent", who: "Other", text: "Pick one", at: 1, deniable: false, label: "" }] },
      { id: "finished", label: "", rows: [{ key: "done/dev.mini.agent", group: "finished", appId: "dev.mini.agent", who: "Agent", text: "Tidy notes · done", at: 5, deniable: false, label: "" }] },
    ];
    expect(ids(input({ requests: [request("r", 1)], agents }))).toEqual(["r", "agent/app/x", "agent/done/dev.mini.agent"]);
    expect(ids(input({ entries: [row("chat", "chat", { unread: true })], agents: agents.slice(1) }))).toEqual(["chat"]);
  });
});
