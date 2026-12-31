import { describe, expect, it } from "vitest";
import { askHowBody, canHelpBody, handoverBody, movedBody, remindBody, stuckBody, takeBackBody, trackBody } from "@mini/briefs/handover";
import type { AnnouncementNotification, AppKeepingNotification, AppListingNotification, AwayNotification, ProjectShareNotification, ContextsTree, OrgNotification } from "@mini/types";
import { applyPresence, arrivalSentence, arrivals, badgeText, flatten, group, inboxLabel, isCanvasChat, isDiscussion, itemKey, markRead, mergeOrg, placeFrom, sameWork, workKey, onlineIn, packShares, presenceLabel, hush, pruneBook, PORTAL_APP, targetOf, toItems, unreadCount, view, whenText, PRESENCE_TTL_MS, type InboxItem, type PresenceBook } from "./inboxLogic";

const base = { title: "Ship v1", sender: "Asha", workspaceId: "ws_1", projectId: "prj_1" };
const task = (id: string, createdAt: number, readAt: number | null = null): OrgNotification => ({ ...base, id, createdAt, readAt, body: "hi", kind: "task", taskId: `t_${id}`, commentId: "c1" });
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
  it("says of a place only what the reader cannot see from where they are", () => {
    const to = { account: "acc", org: "org_1", workspace: "ws_1", project: "prj_1" }, words = "Launch in Design", from = (at: object, place: object = to) => placeFrom(at, place, words, "Launch");
    expect(from({ account: "acc", org: "acc/org_1", workspace: "acc/ws_1", project: "acc/prj_1" })).toBe("");
    expect(from({ account: "acc", org: "org_1", workspace: "ws_1" })).toBe("Launch");
    expect(from({ account: "acc", org: "org_1", workspace: "ws_1", project: "prj_2" })).toBe("Launch");
    expect(from({ account: "acc", org: "org_1", workspace: "ws_2" })).toBe(words);
    expect(from({ account: "other", org: "org_1", workspace: "ws_1", project: "prj_1" })).toBe(words);
    expect(from({ workspace: "local:me" })).toBe(words);
    // The workspace's own, read from one of its projects; and what is the whole team's.
    expect(placeFrom({ account: "acc", org: "org_1", workspace: "ws_1", project: "prj_1" }, { ...to, project: null }, "Design")).toBe("Design");
    expect(placeFrom({ account: "acc", org: "org_1", workspace: "ws_1" }, { account: "acc", org: "org_1", workspace: null }, "Acme")).toBe("Acme");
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
    expect(v).toMatchObject({ who: "Asha", what: "mentioned you in", title: "Ship v1", where: "Launch in Design", unread: true, openLabel: "Open in Board" });
    expect(v.label).toContain("Unread. Asha mentioned you in Ship v1. hi. Launch in Design.");
    expect(v.away).toBe("Launch in Design");
    expect(flatten(g)).toHaveLength(4);
    expect(group(tree, [], 0)).toEqual([]);
  });
  it("puts what waits on the reader first, and words the row by it when something newer was said", () => {
    const given = { ...task("g", 5), kind: "task_assigned", assignee: "user:u", taskId: "t_g", title: "Fix it", commentId: undefined } as unknown as OrgNotification;
    const later = { ...task("l", 50), taskId: "t_g", title: "Fix it" } as unknown as OrgNotification;
    const g = group(tree, items(task("a", 40), given, later, task("read", 60, 61)), 60_000);
    expect(g.map((x) => [x.label, x.items.map((v) => v.item.note.id)])).toEqual([["Waiting on you", ["g"]], ["New", ["a"]], ["Earlier", ["read"]]]);
    expect(g[0].items[0]).toMatchObject({ what: "assigned you", count: 2, unreadCount: 2, yours: true });
    // Once it is read it is history like the rest.
    expect(group(tree, items({ ...given, readAt: 9 } as OrgNotification), 60_000).map((x) => x.id)).toEqual(["earlier"]);
  });
  it("keeps what the Board says of a task in the task's own row, and asks whether it is what was needed until it moves on", () => {
    const link = "mini://open?app=dev.mini.teamboard&item=task%3At_f&ws=ws_1&prj=prj_1", mine = { app: () => undefined, item: () => undefined, me: () => "u" };
    const told = (id: string, at: number, words: string) => ({ ...msg, id, messageId: id, createdAt: at, title: "the task “Logo”", body: `@{user:u}: ${words}\n${link}` }) as OrgNotification;
    const ask = told("ask", 10, "Finished: moved from Doing to Done. Is this what you needed?");
    // "Finished", with what was done, came right after: one row, that still asks.
    const note = { ...task("n", 12), taskId: "t_f", title: "Logo", body: "Finished. @{u}\nIn two sizes." } as OrgNotification;
    const all = items(told("m", 5, "Moved from To do to Doing."), ask, note), [g, ...more] = group(tree, all, 60_000, mine);
    expect([unreadCount(all), more.length, g.id, g.items.length]).toEqual([1, 0, "yours", 1]);
    expect(g.items[0]).toMatchObject({ what: "finished", title: "the task “Logo”", said: "In two sizes. Is this what you needed?", count: 3 });
    // Moved out of Done again: nothing is asked any more.
    expect(group(tree, items(ask, told("back", 20, "Moved from Done to Doing.")), 60_000, mine)[0]).toMatchObject({ id: "new", items: [{ said: "Moved from Done to Doing." }] });
  });
  it("puts a question to the reader with what waits, after work that has answers of its own", () => {
    const asked = (id: string, at: number, body: string, more: object = {}) => ({ ...task(id, at), sender: "Ben", taskId: "t_q", title: "Fix it", body, ...more }) as OrgNotification;
    const mine = { app: () => undefined, item: () => undefined, me: () => "u" };
    const one = (...n: OrgNotification[]) => { const g = group(tree, items(...n), 60_000, mine); return { in: g[0].id, id: g[0].items[0].item.note.id, what: g[0].items[0].what }; };
    // A newer line under it does not hide the question.
    expect(one(asked("q", 5, "@{u} is Friday fine? I am out on Monday."), asked("l", 9, "@{u} thanks"))).toEqual({ in: "yours", id: "q", what: "asked you in" });
    expect(one(asked("q", 5, "@{u} see https://x.test/?a=1"))).toEqual({ in: "new", id: "q", what: "mentioned you in" });
    expect(one(asked("q", 9, "@{u} is Friday fine?"), asked("h", 5, "Handed over to @{u}."))).toEqual({ in: "yours", id: "h", what: "handed you" });
    // Finished since, so nothing is asked any more.
    expect(one(asked("q", 5, "@{u} is Friday fine?"), asked("f", 9, "Finished. @{u}")).in).toBe("new");
  });
  it("shows what somebody else wrote about work that was given, a question first, until it is read", () => {
    const asked = (id: string, at: number, sender: string, body: string, more: object = {}) => ({ ...task(id, at), sender, taskId: "t_q", title: "Book the hall", body, ...more }) as OrgNotification;
    const mine = { app: () => undefined, item: () => undefined, me: () => "u" }, given = asked("g", 1, "Asha", "", { kind: "task_assigned", assignee: "user:u", commentId: undefined });
    const row = (...n: OrgNotification[]) => group(tree, items(...n), 60_000, mine)[0].items[0];
    const v = row(given, asked("q", 5, "Mina", "@{u} the 14th is free, shall I book it?"), asked("l", 9, "Ben", "@{u} nice"));
    expect(v).toMatchObject({ who: "Asha", what: "assigned you", also: { who: "Mina", words: "The 14th is free, shall I book it?" } });
    expect(v.label).toContain("Mina: The 14th is free, shall I book it? ");
    expect(row(given, asked("l", 9, "Ben", "@{u} nice")).also).toEqual({ who: "Ben", words: "Nice" });
    // What was read, what the Board says itself, and more lines under a question say nothing extra.
    expect(row(given).also).toBeUndefined();
    expect(row(given, asked("q", 5, "Mina", "@{u} shall I?", { readAt: 6 })).also).toBeUndefined();
    expect(row(given, { ...msg, id: "m", messageId: "m", createdAt: 5, title: "the task “Book the hall”", body: "@{user:u}: Moved from To do to Doing.\nmini://open?app=dev.mini.teamboard&item=task%3At_q&ws=ws_1&prj=prj_1" } as OrgNotification)).toMatchObject({ count: 2, also: undefined });
    expect(row(asked("q", 5, "Mina", "@{u} shall I?"), asked("l", 9, "Ben", "@{u} nice")).also).toBeUndefined();
  });
  it("words a reminder and a message that was not sent as the reader's own, each a row that waits for them", () => {
    const own = (id: string, why: "saved" | "unsent", more = {}) => ({ ...msg, id, why, sender: "Ben", title: "launch", body: "Handed over to @{u}.", ...more }) as OrgNotification;
    const rows = group(tree, items({ ...msg, title: "launch", createdAt: 9 }, own("s", "saved"), own("l", "unsent"), own("d", "unsent", { title: null })), 60_000);
    expect(rows.map((g) => [g.id, g.items.map((v) => `${v.who} ${v.what}`).sort()])).toEqual([["yours", ["Portal could not send your message to", "Portal could not send your message to", "You asked to come back to Ben's message in"]], ["new", [expect.stringContaining("mentioned you in")]]]);
    expect(flatten(rows).find((v) => v.item.note.id === "d")?.label).toContain("could not send your message to a conversation");
    expect(targetOf(items(own("l", "unsent"))[0])).toEqual({ appId: "dev.mini.portal", viewId: "main", params: { section: "messages", waiting: "1" } });
  });
  it("says a thanks as it is: a row of its own that waits for nobody and opens Thanks", () => {
    const n = { ...msg, id: "thx_1", why: "thanks", sender: "Ben", title: "Design", body: "Handed over to @{u}. Can you?" } as OrgNotification;
    const [g] = group(tree, items(n), 60_000), v = flatten([g])[0];
    expect([g.id, v.who, v.what]).toEqual(["new", "Ben", "thanked you in"]);
    expect(targetOf(items(n)[0])).toEqual({ appId: "dev.mini.portal", viewId: "main", params: { section: "thanks", thanks: "thx_1" } });
  });
  it("names the agent that handed something over for a teammate, and only for a hand-over", () => {
    const words = { app: () => undefined, item: () => undefined, me: () => "u", via: () => "Claude" };
    const one = (body: string) => group(tree, items({ ...task("h", 5), sender: "Ben", taskId: "t_g", title: "Fix it", body } as OrgNotification), 60_000, words)[0].items[0];
    expect(one("Handed over to @{u}.")).toMatchObject({ who: "Ben", by: "Ben via Claude", what: "handed you" });
    expect(one("Handed over to @{u}.").label).toContain("Ben via Claude handed you Fix it.");
    expect(one("@{u} thanks").by).toBe("Ben");
  });
  it("words what came of a hand-over: they have it, gave it back or finished it", () => {
    const said = (id: string, at: number, body: string, more: object = {}) => ({ ...task(id, at), taskId: "t_g", title: "Fix it", sender: "Ben", body, ...more }) as OrgNotification;
    const mine = { app: () => undefined, item: () => "Launch plan", me: () => "u" };
    const one = (...n: OrgNotification[]) => { const g = group(tree, items(...n), 60_000, mine); return { in: g[0].id, ...g[0].items[0] }; };
    expect(one(said("a", 5, "I have this. @{u}"))).toMatchObject({ in: "new", who: "Ben", what: "has", title: "Fix it", said: undefined });
    expect(one(said("a", 5, "Giving this back. @{u}\nI am away next week"))).toMatchObject({ in: "yours", what: "gave back", said: "I am away next week" });
    expect(one(said("a", 5, "Finished. @{zed} @{u}\nSent to @{u}"))).toMatchObject({ in: "new", what: "finished", said: "Sent to @you" });
    // Told to somebody else, or only the same words in a sentence: a mention like any other.
    expect(one(said("a", 5, "Finished. @{zed}\ncc @{u}")).what).toBe("mentioned you in");
    // They took it again after giving it back: nothing waits any more.
    expect(one(said("a", 5, "Giving this back. @{u}"), said("b", 9, "I have this. @{u}"))).toMatchObject({ in: "new", what: "has", count: 2 });
    // Whoever gave it took it back: the hand-over under it asks for nothing any more.
    expect(one(said("a", 5, handoverBody("u", {})), said("b", 9, takeBackBody("u")))).toMatchObject({ in: "new", what: "took back", said: undefined });
    const item = (body: string, title: string | null) => ({ ...msg, body, title }) as OrgNotification;
    expect(one(item("@{user:u} I have this.", "comments:dev.mini.canvas:c1"))).toMatchObject({ what: "has", title: "Launch plan" });
    expect(one(item("@{user:u} I have this.", "general")).what).toBe("mentioned you in");
    expect([said("a", 5, "I have this. @{u}"), said("a", 5, "Finished. @{u}"), msg].map((n) => hush(toItems("a", "o", "O", [n]), "u")[0].note.readAt !== null)).toEqual([true, false, false]);
  });
  it("words how a teammate says a task goes, and puts one who is stuck with what waits on the reader", () => {
    const said = (id: string, at: number, body: string) => ({ ...task(id, at), taskId: "t_g", title: "Fix it", sender: "Ben", body }) as OrgNotification;
    const one = (...n: OrgNotification[]) => { const g = group(tree, items(...n), 60_000, { app: () => undefined, item: () => undefined, me: () => "u" }); return { in: g[0].id, ...g[0].items[0] }; };
    const stuck = said("a", 5, stuckBody("u", "waiting for the printer", "Doing"));
    expect(one(said("a", 5, trackBody("u", "Doing")))).toMatchObject({ in: "new", who: "Ben", what: "is on track with", title: "Fix it", said: undefined });
    expect(one(stuck)).toMatchObject({ in: "yours", what: "is stuck on", said: "Waiting for the printer" });
    expect(one(said("a", 5, movedBody("u", "2027-01-04", "2027-01-08", "Doing")))).toMatchObject({ in: "new", what: "has a new date for", said: "Moved to Friday 8 January, was Monday 4" });
    // It moves again, so nobody waits for the reader; a question they asked before still does.
    expect(one(stuck, said("b", 9, trackBody("u")))).toMatchObject({ in: "new", what: "is on track with", count: 2 });
    expect(one(said("q", 5, "@{u} is Friday fine?"), said("b", 9, trackBody("u")))).toMatchObject({ in: "yours", what: "asked you in" });
    // Asked how it goes before the assignment was read: the question leads, since its answer says that the reader has it too.
    expect(one({ ...task("g", 5), kind: "task_assigned", taskId: "t_g", title: "Fix it", assignee: "user:u" } as unknown as OrgNotification, said("q", 9, askHowBody("u")))).toMatchObject({ in: "yours", what: "asked you in", said: "How is this going?", count: 2 });
    // Told to somebody else: a mention like any other.
    expect(one(said("a", 5, stuckBody("zed", "see @{u}"))).what).toBe("mentioned you in");
  });
  it("words what a teammate asks for on a task, and puts it with what waits on the reader", () => {
    const said = (id: string, at: number, body: string) => ({ ...task(id, at), taskId: "t_g", title: "Fix it", sender: "Ben", body }) as OrgNotification;
    const one = (...n: OrgNotification[]) => { const g = group(tree, items(...n), 60_000, { app: () => undefined, item: () => undefined, me: () => "u" }); return { in: g[0].id, ...g[0].items[0] }; };
    expect(one(said("a", 5, "Ready for review. @{u}\nThe second page"))).toMatchObject({ in: "yours", who: "Ben", what: "wants you to look at", title: "Fix it", said: "The second page" });
    expect(one(said("a", 5, "Can I have this back? @{u}"))).toMatchObject({ in: "yours", what: "wants back", said: undefined });
    expect(one(said("a", 5, "Sent back. @{u}\nThe date is wrong"))).toMatchObject({ in: "yours", what: "sent back", said: "The date is wrong" });
    expect(one(said("a", 5, "Not finished yet. @{u}\nThe back is blank"))).toMatchObject({ in: "yours", what: "sent back", said: "The back is blank" });
    // For somebody else, or finished since: nothing waits.
    expect(one(said("a", 5, "Ready for review. @{zed}\ncc @{u}"))).toMatchObject({ in: "new", what: "mentioned you in" });
    expect(one(said("a", 5, "Looks good. @{u}"))).toMatchObject({ in: "new", who: "Ben", what: "said “Looks good” to", title: "Fix it", said: undefined });
    expect(one(said("a", 5, "Ready for review. @{u}"), said("b", 9, "Finished. @{u}"))).toMatchObject({ in: "new", what: "finished" });
  });
  it("words an offer of help and a reminder as sentences, and keeps a reminder with what it reminds of", () => {
    const said = (id: string, at: number, body: string) => ({ ...task(id, at), taskId: "t_g", title: "Fix it", sender: "Cy", body }) as OrgNotification;
    const one = (...n: OrgNotification[]) => { const g = group(tree, items(...n), 60_000, { app: () => undefined, item: () => undefined, me: () => "u" }); return { in: g[0].id, ...g[0].items[0] }; };
    const offer = one(said("a", 5, canHelpBody("u")));
    expect(offer).toMatchObject({ in: "new", who: "Cy", what: "can help with", title: "Fix it", said: undefined });
    expect(offer.label).toContain("Cy can help with Fix it. Launch in Design.");
    for (const [about, what] of [["look", "is still waiting for your look at"], ["answer", "is still waiting for your answer on"], ["decision", "is still waiting for your decision on"]] as const)
      expect(one(said("a", 5, remindBody("u", about)))).toMatchObject({ in: "yours", who: "Cy", what, title: "Fix it", said: undefined });
    expect(one(said("a", 5, "Ready for review. @{u}\nThe second page"), said("b", 9, remindBody("u", "look")))).toMatchObject({ in: "yours", count: 2, what: "is still waiting for your look at" });
    // For somebody else, or with more in it: words like any other, shown whole.
    for (const body of [canHelpBody("zed"), remindBody("zed", "look")]) expect(one(said("a", 5, body)).what, body).toBe("mentioned you in");
    expect(one(said("a", 5, "I can help. @{u} but not today"))).toMatchObject({ in: "new", what: "mentioned you in", said: "I can help. @you but not today" });
    expect(one(said("a", 5, "Still waiting for your look. @{zed} cc @{u}"))).toMatchObject({ in: "new", what: "mentioned you in" });
  });
  it("says the date of what waits on the reader, and puts what is due today or late first", () => {
    const now = new Date(2026, 11, 24, 12).getTime();
    const due = (id: string, at: number, day?: string, more: object = {}) => ({ ...task(id, at), kind: "task_assigned", assignee: "user:u", taskId: id, title: id, commentId: undefined, ...(day ? { due: day } : {}), ...more }) as unknown as OrgNotification;
    const [yours, news] = group(tree, items(due("later", 50, "2026-12-25"), due("plain", 40), due("today", 30, "2026-12-24"), due("late", 20, "2026-12-22"), task("m", 10), { ...task("n", 5), due: "2026-12-24", taskId: "n" } as unknown as OrgNotification), now);
    expect(yours.items.map((v) => [v.title, v.due?.late])).toEqual([["late", true], ["today", false], ["later", false], ["plain", undefined]]);
    expect([yours.items[1].due?.words, yours.items[2].label.includes("Due tomorrow. ")]).toEqual(["Due today", true]);
    expect(news.items.map((v) => v.due)).toEqual([undefined, undefined]); // a mention asks nothing by that date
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
    // Days are counted by the calendar: after midnight, the night before last is not yesterday.
    const days = (d: number, h: number, at = new Date(2026, 11, 24, 8)) => whenText(new Date(2026, 11, d, h).getTime(), at.getTime());
    expect([days(23, 2), days(22, 23), days(18, 23), days(23, 1, new Date(2026, 11, 24, 23))]).toEqual(["Yesterday", "2 days ago", "6 days ago", "Yesterday"]);
    // An older one is a date as people write it, with the year only when it is another year's.
    const at = new Date(2026, 11, 3, 9).getTime();
    expect(whenText(at, new Date(2026, 11, 24, 9).getTime())).toMatch(/^(3 Dec|Dec 3)$/);
    expect(whenText(at, new Date(2027, 1, 24, 9).getTime())).toContain("2026");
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

describe("actionable queue (Prompt 22)", () => {
  const assigned = (id: string, at: number, readAt: number | null = null): OrgNotification => ({ ...base, id, createdAt: at, readAt, body: "Ship v1", kind: "task_assigned", taskId: "t_ship", assignee: "user:u" });
  const review = (id: string, at: number): OrgNotification => ({ ...base, id, createdAt: at, readAt: null, body: "", kind: "review_requested", taskId: "t_ship" });
  const mention = (id: string, at: number): OrgNotification => ({ ...base, id, createdAt: at, readAt: null, body: "see this", kind: "task", taskId: "t_ship", commentId: `c_${id}` });
  const canvas = (id: string, at: number): OrgNotification => ({ ...base, id, createdAt: at, readAt: null, body: "@you", kind: "message", conversationId: "cv_room", messageId: `ms_${id}`, title: "canvas:room_1", projectId: null });

  it("says what gave a task on for somebody: they did not choose the reader themselves", () => {
    const [row] = flatten(group(tree, items({ ...assigned("n1", 1), via: "Team rule" } as OrgNotification), 0)), [own] = flatten(group(tree, items(assigned("n1", 1)), 0));
    expect([row.who, row.by, own.by]).toEqual(["Asha", "Asha via Team rule", "Asha"]);
    expect(row.label).toContain("Asha via Team rule assigned you Ship v1.");
  });
  it("brings an assignment, a review request and a Canvas mention together, one row per piece of work", () => {
    const all = items(assigned("n1", 1), mention("n2", 2), review("n3", 3), canvas("n4", 4), canvas("n5", 5));
    const rows = flatten(group(tree, all, 0));
    expect(rows).toHaveLength(2);
    const [ship, chat] = rows; // the review waits on the reader, so it leads the newer mentions
    expect(chat).toMatchObject({ count: 2, unreadCount: 2, title: "the canvas chat", openLabel: "Open in Canvas" });
    expect(chat.item.note.id).toBe("n5");
    expect(ship).toMatchObject({ count: 3, unreadCount: 3, what: "asked you to review", title: "Ship v1", openLabel: "Open in Board" });
    expect(ship.keys).toHaveLength(3);
    expect(ship.label).toContain("3 updates, 3 unread.");
    expect(unreadCount(all)).toBe(2);
    expect(sameWork(all, all[0].key).map((i) => i.note.id).sort()).toEqual(["n1", "n2", "n3"]);
    expect(sameWork(all, "missing")).toEqual([]);
  });

  it("collapses duplicate delivery of the same notification and keeps the row read when a stale copy arrives", () => {
    const once = mergeOrg([], "acc", "org_1", items(review("n3", 3), review("n3", 3), review("n3", 3)));
    expect(once).toHaveLength(1);
    const read = markRead(once, once[0].key, 50);
    const again = mergeOrg(read, "acc", "org_1", items(review("n3", 3)), new Set([once[0].key]));
    expect(again).toHaveLength(1);
    expect(again[0].note.readAt).not.toBeNull();
    expect(unreadCount(again)).toBe(0);
  });

  it("keeps unrelated accounts and organisations apart even when their ids collide", () => {
    const a = toItems("acc", "org_1", "Acme", [assigned("n1", 1)]);
    const b = toItems("acc", "org_2", "Beta", [assigned("n1", 1)]);
    const c = toItems("acc2", "org_1", "Acme (other account)", [assigned("n1", 1)]);
    const all = mergeOrg(mergeOrg([...a, ...c], "acc", "org_2", b), "acc", "org_1", a);
    expect(all).toHaveLength(3);
    expect(new Set(all.map(workKey)).size).toBe(3);
    expect(flatten(group(null, all, 0))).toHaveLength(3);
    expect(sameWork(all, a[0].key)).toHaveLength(1);
    expect(unreadCount(all)).toBe(3);
  });

  it("opens the exact item: the task's sheet, Canvas with its chat, never a landing screen", () => {
    const [t] = items(review("n3", 3));
    expect(targetOf(t)).toMatchObject({ appId: "dev.mini.teamboard", viewId: "main", params: { task: "t_ship", workspace: "ws_1", project: "prj_1" } });
    const [c] = items(canvas("n4", 4));
    expect(isCanvasChat(c.note)).toBe(true);
    expect(targetOf(c)).toEqual({ appId: "dev.mini.canvas", viewId: "main", context: { account: "acc", org: "org_1", workspace: "acc/ws_1" }, params: { chat: true, conversation: "cv_room", message: "ms_n4" } });
  });
});

describe("a mention in an item's discussion", () => {
  const noted = (title: string, projectId: string | null = null): OrgNotification => ({ ...base, id: "d1", createdAt: 1, readAt: null, body: "@you", kind: "message", conversationId: "cv_1", messageId: "ms_1", title, projectId }) as OrgNotification;
  const words = (item?: string) => ({ app: (id: string) => (id === "dev.mini.canvas" ? "Canvas" : undefined), item: () => item });
  const row = (title: string, w = words()) => view(tree, items(noted(title)), 60_000, w);

  it("reads as the item's name where it is known, else as the app's", () => {
    expect(row("comments:dev.mini.canvas:launch", words("Launch plan"))).toMatchObject({ what: "mentioned you in", title: "Launch plan", openLabel: "Open in Canvas" });
    expect(row("comments:dev.mini.canvas:launch").title).toBe("a discussion in Canvas");
    expect(row("comments:dev.mini.canvas:launch").label).toContain("mentioned you in a discussion in Canvas.");
    expect(row("comments:dev.gone.app:x")).toMatchObject({ title: "a discussion in App", openLabel: "Open" });
  });

  it("never shows the channel's own title, even one nobody can read", () => {
    for (const t of ["comments:dev.mini.canvas:launch", "comments:dev.mini.canvas:~abc", "comments:<b>:x", "comments:"]) {
      const v = view(tree, items(noted(t)), 60_000);
      expect(`${v.title} ${v.label} ${v.openLabel}`, t).not.toMatch(/comments:|dev\.mini|cv_1|~abc/);
    }
    expect(isDiscussion(noted("comments:core:x"))).toBe(false);
    expect(isDiscussion(noted("design"))).toBe(false);
    // One that leads to no item is still read where all messages are.
    expect(targetOf(items(noted("comments:")) [0]).appId).toBe("dev.mini.portal");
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
  it("counts one heard earlier from then, and never over a newer one", () => {
    const early = ev("u1", "Asha", { data: { session: "s", ago: 40_000, peer: { id: "u1", name: "Asha" } } });
    const b = applyPresence(new Map(), early, 60_000);
    expect(onlineIn(b, active, 60_000).map((p) => p.seenAt)).toEqual([20_000]);
    expect(onlineIn(b, active, 20_001 + PRESENCE_TTL_MS)).toEqual([]);
    const fresh = applyPresence(b, ev("u1", "Asha"), 61_000);
    expect(applyPresence(fresh, early, 62_000)).toBe(fresh);
  });
  it("words the accessible name", () => {
    const p = (name: string) => ({ id: name, name, seenAt: 0 });
    expect(presenceLabel([p("A"), p("B"), p("C")])).toBe("3 teammates online: A, B, C");
    expect(presenceLabel([p("A")])).toBe("1 teammate online: A");
    expect(presenceLabel([p("A"), p("B"), p("C")], 2)).toBe("3 teammates online: A, B and 1 more");
    expect(presenceLabel([])).toBe("");
  });
});

describe("rows about shared apps", () => {
  const app = (id: string, kind: AppListingNotification["kind"], over: Partial<AppListingNotification> = {}): AppListingNotification => ({ ...base, id, createdAt: 1, readAt: null, body: "", title: "Team lunch", projectId: null, kind, listingId: `lst_${id}`, packageId: "com.asha.lunch", version: "1.0.1", status: "approved", ...over });
  const row = (n: AppListingNotification) => group(tree, toItems("acc", "org_1", "Acme", [n]), 0).flatMap((g) => g.items)[0];
  it("says who shares what, who asks, and what was answered", () => {
    expect(row(app("a", "app_shared"))).toMatchObject({ who: "Asha", what: "shared an app with you", title: "Team lunch", openLabel: "See the app" });
    expect(row(app("b", "app_review", { status: "pending" }))).toMatchObject({ what: "asks to share an app", openLabel: "Answer" });
    expect(row(app("c", "app_decided"))).toMatchObject({ what: "said yes to sharing", openLabel: "Open Builder" });
    expect(row(app("d", "app_decided", { status: "rejected" }))).toMatchObject({ what: "said no to sharing" });
  });
  it("opens the Library on that app, in the workspace it was shared in", () => {
    const [t] = toItems("acc", "org_1", "Acme", [app("a", "app_shared")]).map(targetOf);
    expect(t).toMatchObject({ appId: "core", viewId: "library", params: { tab: "apps", add: "com.asha.lunch", from: "Asha" } });
    expect(t?.context).toMatchObject({ account: "acc", org: "org_1" });
  });
  it("says who looks after an app now, and puts what is asked of the reader first", () => {
    const kept = (kind: AppKeepingNotification["kind"], over: object = {}): AppKeepingNotification => ({ ...base, id: kind, createdAt: 1, readAt: null, body: "", title: "Team lunch", projectId: null, workspaceId: null, kind, packageId: "com.asha.lunch", ...over });
    const at = (n: AppKeepingNotification) => group(tree, toItems("acc", "org_1", "Acme", [n]), 0)[0];
    expect(at(kept("app_offer"))).toMatchObject({ id: "yours", items: [{ who: "Asha", what: "asks you to look after", title: "Team lunch", openLabel: "Answer" }] });
    expect(at(kept("app_alone"))).toMatchObject({ id: "yours", items: [{ what: "left, so who looks after", openLabel: "Choose someone" }] });
    expect(at(kept("app_passed"))).toMatchObject({ id: "new", items: [{ what: "now looks after" }] });
    expect(at(kept("app_retired"))).toMatchObject({ id: "new", items: [{ what: "retired", openLabel: "See what changes" }] });
  });
  it("reading about one app does not read what is asked about it", () => {
    const [a, b, c] = toItems("acc", "org_1", "Acme", [app("a", "app_shared"), app("b", "app_review"), app("c", "app_shared")]).map(workKey);
    expect(a).toBe(c);
    expect(a).not.toBe(b);
  });
});

describe("many apps shared with one place", () => {
  const share = (id: string, over: Partial<AppListingNotification> = {}): AppListingNotification => ({ ...base, id, createdAt: Number(id), readAt: null, body: "", title: `App ${id}`, projectId: null, workspaceId: "ws_1", kind: "app_shared", listingId: `lst_${id}`, packageId: `local.app-${id}`, status: null, ...over } as AppListingNotification);
  const rows = (all: InboxItem[]) => group(tree, all, 100).flatMap((g) => g.items);
  const five = ["1", "2", "3", "4", "5"], items = (notes: AppListingNotification[]) => packShares(toItems("acc", "org_1", "Acme", notes));
  it("is one row that names the newest, who shared them and how many", () => {
    const all = items(five.map((id) => share(id, { sender: id === "5" ? "Lena" : "Asha" })));
    expect(rows(all)).toHaveLength(1);
    expect(rows(all)[0]).toMatchObject({ who: "Lena", by: "Lena and Asha", what: "shared 5 apps with you", title: "App 5, App 4 and 3 more", openLabel: "See the apps", count: 5, unread: true });
    expect(unreadCount(all)).toBe(1);
    expect(sameWork(all, all[0].key)).toHaveLength(5);
    expect(rows(items(five.map((id) => share(id, { sender: `P${id}` }))))[0].by).toBe("P5 and 4 others");
    expect(arrivalSentence(tree, all, 100)).toBe("Lena and Asha shared 5 apps with you: App 5, App 4 and 3 more.");
  });
  it("tells of the new ones alone, and names a single new one as any other", () => {
    const one = rows(items(five.map((id) => share(id, id === "5" ? {} : { readAt: 9 }))))[0];
    expect(one).toMatchObject({ what: "shared an app with you", title: "App 5", openLabel: "See the app", unread: true });
    expect(rows(items(five.map((id) => share(id, Number(id) > 3 ? {} : { readAt: 9 }))))[0]).toMatchObject({ what: "shared 2 apps with you", title: "App 5 and App 4" });
    expect(rows(items(five.map((id) => share(id, { readAt: 9 }))))[0]).toMatchObject({ what: "shared 5 apps with you", unread: false });
  });
  it("leaves a few apart, other places apart, and what is asked about an app apart", () => {
    expect(rows(items(five.slice(0, 3).map((id) => share(id))))).toHaveLength(3);
    expect(rows(items(five.map((id) => share(id, { workspaceId: Number(id) > 2 ? "ws_1" : "ws_2" }))))).toHaveLength(5);
    expect(rows(items([...five.map((id) => share(id)), share("6", { kind: "app_review", status: "pending" })]))).toHaveLength(2);
    // The same app told of four times is one app.
    expect(items(["1", "2", "3", "4"].map((id) => share(id, { packageId: "local.app-1" }))).some((i) => i.pack)).toBe(false);
  });
  it("comes apart again when there are few", () => {
    const all = items(five.map((id) => share(id)));
    expect(packShares(all)).toEqual(all);
    expect(packShares(all.slice(0, 2)).some((i) => i.pack)).toBe(false);
  });
});

describe("announcements", () => {
  const note = (id: string, over: Partial<AnnouncementNotification> = {}): AnnouncementNotification => ({ id, kind: "announcement", announcementId: "ann_1", title: "Office closed on Friday", body: "", sender: "Asha", workspaceId: null, projectId: null, createdAt: 1, readAt: null, confirm: false, ...over });
  const groups = (...n: AnnouncementNotification[]) => group(tree, toItems("acc", "org_1", "Acme", n), 0);

  it("says who announced what, and opens it in Portal", () => {
    const [g] = groups(note("ann_1")), row = g.items[0];
    expect(g.id).toBe("new");
    expect([row.who, row.what, row.title, row.openLabel, row.where]).toEqual(["Asha", "announced", "Office closed on Friday", "Read it", "Acme"]);
    expect(targetOf(row.item)).toEqual({ appId: PORTAL_APP, viewId: "main", params: { section: "announcements", announcement: "ann_1" } });
  });
  it("waits on the reader while it asks them to confirm, and a reminder is the same row", () => {
    const [g] = groups(note("ann_1~5", { confirm: true, createdAt: 5 }), note("ann_1", { confirm: true, readAt: 2 }));
    expect([g.id, g.items.length, g.items[0].count]).toEqual(["yours", 1, 2]);
    expect(g.items[0].label).toContain("Asha asks you to confirm you read Office closed on Friday.");
    expect(g.items[0].openLabel).toBe("Read and confirm");
  });
});

describe("a project offered to a workspace", () => {
  it("waits on the reader until it is answered, and opens where it is", () => {
    const note: ProjectShareNotification = { id: "psh_1", kind: "project_share", title: "Handover", body: "Shall we?", sender: "Mia", workspaceId: null, projectId: null, createdAt: 1, readAt: null };
    const [g] = group(tree, toItems("acc", "org_1", "Acme", [note]), 0), [v] = g.items;
    expect(g.id).toBe("yours");
    expect(`${v.who} ${v.what} ${v.title}: ${v.openLabel}`).toBe("Mia offers you a project Handover: Answer");
    expect(targetOf(v.item)).toEqual({ appId: PORTAL_APP, viewId: "main", params: { section: "projects" } });
  });
});

describe("time away", () => {
  it("asks who covers, in days a person reads, and opens where it is answered", () => {
    const note = (asks: boolean): AwayNotification => ({ id: `away_${asks}`, kind: "time_away", asks, from: "2027-01-05", until: "2027-01-09", title: null, body: "", sender: "Mia", workspaceId: null, projectId: null, createdAt: 1, readAt: null });
    const [g] = group(tree, toItems("acc", "org_1", "Acme", [note(true), note(false)]), 0);
    expect(g.id).toBe("yours");
    expect(g.items.map((v) => `${v.who} ${v.what} ${v.title}: ${v.openLabel}`).sort()).toEqual(["Mia asks you to cover Jan 5 to Jan 9: Answer", "Mia cannot cover for you Jan 5 to Jan 9: Choose someone else"]);
    expect(targetOf(g.items[0].item)).toEqual({ appId: PORTAL_APP, viewId: "main", params: { section: "people", view: "away" } });
  });
});
