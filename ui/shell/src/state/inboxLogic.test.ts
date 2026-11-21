import { describe, expect, it } from "vitest";
import type { ContextsTree, OrgNotification } from "@mini/types";
import { applyPresence, arrivalSentence, arrivals, badgeText, flatten, group, inboxLabel, itemKey, markRead, mergeOrg, onlineIn, presenceLabel, pruneBook, targetOf, toItems, unreadCount, whenText, PRESENCE_TTL_MS, type PresenceBook } from "./inboxLogic";

const base = { title: "Ship v1", sender: "Asha", workspaceId: "ws_1", projectId: "prj_1" };
const task = (id: string, createdAt: number, readAt: number | null = null): OrgNotification => ({ ...base, id, createdAt, readAt, body: "hi", kind: "task", taskId: "t_" + id, commentId: "c1" });
const msg: OrgNotification = { ...base, id: "m1", createdAt: 5, readAt: null, body: "yo", kind: "message", conversationId: "cv_1", messageId: "ms_1", title: null, projectId: null };
const items = (...n: OrgNotification[]) => toItems("acc", "org_1", "Acme", n);
const tree = { local: [], active: { workspace: "x" }, accounts: [{ id: "acc", portalUrl: "", user: { id: "u", email: "", name: "" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Design", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }] }] } as ContextsTree;

describe("inbox rows", () => {
  it("counts unread and words the button", () => {
    const i = items(task("a", 1), task("b", 2, 9));
    expect(unreadCount(i)).toBe(1);
    expect(inboxLabel(3)).toBe("Inbox, 3 unread");
    expect(inboxLabel(0)).toBe("Inbox");
    expect(badgeText(0)).toBe("");
    expect(badgeText(120)).toBe("99+");
  });
  it("dedupes within and across reads, keeps other orgs, and keeps a row read that a slow answer calls unread", () => {
    const other = toItems("acc", "org_2", "Beta", [task("a", 5)]);
    const first = mergeOrg([], "acc", "org_1", items(task("a", 1), task("a", 1), task("b", 2)));
    expect(first).toHaveLength(2);
    const merged = mergeOrg([...first, ...other], "acc", "org_1", items(task("a", 1)), new Set([itemKey("acc", "org_1", "a")]));
    expect(merged.map((m) => m.key)).toEqual([itemKey("acc", "org_2", "a"), itemKey("acc", "org_1", "a")]);
    expect(merged.find((m) => m.org === "org_1")!.note.readAt).not.toBeNull();
  });
  it("marks read once", () => {
    const i = items(task("a", 1));
    const r = markRead(i, i[0].key, 77);
    expect(r[0].note.readAt).toBe(77);
    expect(markRead(r, i[0].key, 99)[0].note.readAt).toBe(77);
  });
  it("groups unread first, newest first, and words who/what/where/when", () => {
    const g = group(tree, items(task("old", 10), task("read", 30, 31), task("new", 20), msg), 20 * 60_000);
    expect(g.map((x) => x.id)).toEqual(["new", "earlier"]);
    expect(g[0].items.map((v) => v.item.note.id)).toEqual(["new", "old", "m1"]);
    expect(g[1].items.map((v) => v.item.note.id)).toEqual(["read"]);
    const v = g[0].items[0];
    expect(v).toMatchObject({ who: "Asha", what: "mentioned you in", title: "Ship v1", where: "Launch in Design", unread: true, openLabel: "Open in Team Board" });
    expect(v.label).toContain("Unread. Asha mentioned you in Ship v1. Launch in Design.");
    expect(flatten(g)).toHaveLength(4);
    expect(group(tree, [], 0)).toEqual([]);
  });
  it("falls back to the organisation when the place is unknown", () => {
    const v = group(null, items(msg), 0)[0].items[0];
    expect(v.where).toBe("Acme");
    expect(v.openLabel).toBe("Open in Portal");
  });
  it("says when in words", () => {
    expect(whenText(100_000, 100_000)).toBe("just now");
    expect(whenText(0, 5 * 60_000)).toBe("5 min ago");
    expect(whenText(0, 3 * 3600_000)).toBe("3 h ago");
    expect(whenText(0, 30 * 3600_000)).toBe("Yesterday");
  });
  it("opens a task in Team Board with its context, and a message in Portal", () => {
    const [t] = items(task("a", 1));
    expect(targetOf(t)).toMatchObject({ appId: "dev.mini.teamboard", viewId: "main", context: { account: "acc", org: "org_1", workspace: "acc/ws_1", project: "prj_1" }, params: { task: "t_a", workspace: "ws_1" } });
    const [m] = items(msg);
    expect(targetOf(m)).toEqual({ appId: "dev.mini.portal", viewId: "main", params: { section: "messages", conversation: "cv_1", message: "ms_1" } });
  });
  it("finds arrivals: nothing on first load, only unread unseen rows after", () => {
    const i = items(task("a", 1), task("b", 2), task("c", 3, 4));
    expect(arrivals(null, i)).toEqual([]);
    expect(arrivals(new Set([i[0].key]), i).map((x) => x.note.id)).toEqual(["b"]);
    expect(arrivalSentence(tree, arrivals(new Set(), items(task("a", 1), task("b", 2))), 0)).toBe("Asha mentioned you in Ship v1. 1 more in your inbox.");
    expect(arrivalSentence(tree, [], 0)).toBe("");
  });
});

describe("presence", () => {
  const ev = (id: string, name: string, extra: object = {}) => ({ account: "acc", orgId: "org_1", scope: { kind: "workspace", workspaceId: "ws_1" }, data: { session: "s", peer: { id, name } }, ...extra });
  const active = { account: "acc", org: "org_1", workspace: "acc/ws_1" };
  it("lists teammates once, sorted, without me, and drops bye and stale peers", () => {
    let b: PresenceBook = new Map();
    b = applyPresence(b, ev("u2", "Ben"), 1000);
    b = applyPresence(b, ev("u1", "Asha"), 1000);
    b = applyPresence(b, ev("u1", "Asha", { scope: { kind: "project", workspaceId: "ws_1", projectId: "prj_1" } }), 2000);
    b = applyPresence(b, ev("me", "Me", { mine: true }), 1000);
    b = applyPresence(b, { data: { peer: {} } }, 1000);
    expect(onlineIn(b, active, 3000).map((p) => p.name)).toEqual(["Asha", "Ben"]);
    const inProject = applyPresence(new Map(), ev("u1", "Asha", { scope: { kind: "project", workspaceId: "ws_1", projectId: "prj_1" } }), 1000);
    expect(onlineIn(inProject, { ...active, project: "prj_1" }, 3000).map((p) => p.name)).toEqual(["Asha"]);
    expect(onlineIn(inProject, { ...active, project: "prj_9" }, 3000)).toEqual([]);
    expect(onlineIn(b, { ...active, org: "org_2" }, 3000)).toEqual([]);
    expect(onlineIn(b, undefined, 3000)).toEqual([]);
    expect(onlineIn(b, active, 1000 + PRESENCE_TTL_MS + 1).map((p) => p.name)).toEqual(["Asha"]);
    expect(pruneBook(b, 2000 + PRESENCE_TTL_MS + 1).size).toBe(0);
    const bye = applyPresence(b, ev("u2", "Ben", { data: { bye: true, peer: { id: "u2", name: "Ben" } } }), 3000);
    expect(onlineIn(bye, active, 3000).map((p) => p.name)).toEqual(["Asha"]);
  });
  it("words the accessible name", () => {
    const p = (name: string) => ({ id: name, name, seenAt: 0 });
    expect(presenceLabel([p("A"), p("B"), p("C")])).toBe("3 teammates online: A, B, C");
    expect(presenceLabel([p("A")])).toBe("1 teammate online: A");
    expect(presenceLabel([p("A"), p("B"), p("C")], 2)).toBe("3 teammates online: A, B and 1 more");
    expect(presenceLabel([])).toBe("");
  });
});
