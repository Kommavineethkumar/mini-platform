import { expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { toItems, waitsOnMe, type InboxItem, type InboxNote } from "./inboxLogic";
import { MUTES_MAX, heldWords, inSight, keepBack, listed, muteInSight, muteKey, parseMutes, placeOf, thingOf, thingWords, withMute, withoutMute, type Mute } from "./inboxMuteLogic";

const base = { sender: "Ana", workspaceId: "ws_1", projectId: "p_1", readAt: null, body: "", createdAt: 5 };
const one = (n: Record<string, unknown>, org = "org_1"): InboxItem => toItems("a_1", org, "Acme", [{ ...base, id: "n1", ...n } as unknown as InboxNote])[0];
const said = (o: Record<string, unknown> = {}) => one({ kind: "message", conversationId: "cv_1", messageId: "ms_1", title: "general", body: "@{user:u} look", ...o });
const about = (o: Record<string, unknown> = {}) => one({ kind: "task", taskId: "t_1", commentId: "c_1", title: "Ship it", body: "@{user:u} look", ...o });
const mute = (o: Partial<Mute> = {}): Mute => ({ account: "a_1", org: "org_1", kind: "conversation", id: "cv_1", title: "general", at: 1, ...o });
const me = () => "u";
const tree = { local: [], accounts: [{ id: "a_1", orgs: [{ id: "org_1", name: "Acme", workspaces: [{ id: "a_1/ws_1", name: "Design", projects: [{ id: "p_1", name: "Launch" }] }] }] }] } as unknown as ContextsTree;

it("reads the stored list and leaves out what is not a mute", () => {
  expect(parseMutes(undefined)).toEqual([]);
  expect(parseMutes([null, 3, {}, { ...mute(), kind: "app" }, { ...mute(), at: "x" }, { ...mute(), title: " " }, mute()])).toEqual([mute()]);
  expect(parseMutes([mute({ at: 1 }), mute({ at: 9 }), mute({ kind: "task", at: 4 })]).map((m) => [m.kind, m.at])).toEqual([["conversation", 9], ["task", 4]]);
});
it("keeps the newest mutes when there are too many", () => {
  const many = Array.from({ length: MUTES_MAX + 5 }, (_, i) => mute({ id: `cv_${i}`, at: i }));
  const kept = parseMutes(many);
  expect(kept).toHaveLength(MUTES_MAX);
  expect(kept[0].id).toBe(`cv_${MUTES_MAX + 4}`);
});
it("adds a mute once and takes it away, whichever way its organisation is written", () => {
  const list = withMute([mute()], mute({ org: "a_1/org_1", at: 7 }));
  expect(list.map((m) => m.at)).toEqual([7]);
  expect(withoutMute(list, muteKey(mute()))).toEqual([]);
});

it("says what a row and its place are, to mute", () => {
  expect(thingOf(said(), undefined, 3)).toEqual(mute({ at: 3, in: { workspace: "ws_1", project: "p_1" } }));
  expect(thingOf(about(), undefined, 3)).toEqual(mute({ kind: "task", id: "t_1", title: "Ship it", at: 3, in: { workspace: "ws_1", project: "p_1" } }));
  expect(thingOf(one({ kind: "app_shared", packageId: "x", listingId: "l", title: "X" }))).toBeNull();
  expect([said({ title: null }), said({ title: "comments:dev.mini.canvas:b1" })].map((it) => thingOf(it)?.title)).toEqual(["Messages with Ana", "a discussion in Canvas"]);
  expect(["a discussion in Canvas", "an app", "the note “Plan”", "about us", "theme"].map(listed)).toEqual(["A discussion in Canvas", "An app", "The note “Plan”", "about us", "theme"]);
  expect(placeOf(tree, said(), 3)).toEqual(mute({ kind: "project", id: "p_1", title: "Launch", at: 3 }));
  expect(placeOf(tree, said({ projectId: null }), 3)).toEqual(mute({ kind: "workspace", id: "ws_1", title: "Design", at: 3 }));
  expect(placeOf(tree, said({ workspaceId: null, projectId: null }))).toBeNull();
  expect(placeOf(tree, said({ projectId: "p_gone" }))).toBeNull();
  expect([thingWords(about().note), thingWords(said().note), thingWords(said({ title: "canvas:b" }).note)]).toEqual(["this task", "this conversation", "this chat"]);
});

it("lets go of what is in a place the person does not see any more", () => {
  const place = (projectId: string | null, workspaceId: string | null = "ws_1") => said({ workspaceId, projectId });
  expect([place("p_1"), place(null), place(null, null), place("p_gone"), place(null, "ws_gone")].map((it) => inSight(tree, it))).toEqual([true, true, true, false, false]);
  const kept = [mute(), mute({ in: { workspace: "ws_1", project: "p_1" } }), mute({ kind: "project", id: "p_1" }), mute({ kind: "workspace", id: "ws_1" })];
  const gone = [mute({ in: { workspace: "ws_1", project: "p_gone" } }), mute({ in: { workspace: "ws_gone" } }), mute({ kind: "project", id: "p_gone" }), mute({ kind: "workspace", id: "ws_gone" })];
  expect([...kept, ...gone].map((m) => muteInSight(tree, m))).toEqual([true, true, true, true, false, false, false, false]);
  // Where it is survives being kept; anything else in its place does not.
  expect(parseMutes([kept[1], { ...mute({ id: "cv_2" }), in: { workspace: 4 } }]).map((m) => m.in)).toEqual([{ workspace: "ws_1", project: "p_1" }, undefined]);
});

it("keeps back mentions and news, and lets through what waits on the person", () => {
  const waits = (it: InboxItem) => waitsOnMe(it.note, "u");
  expect([said(), about(), one({ kind: "task_work", taskId: "t_1", assignee: "bot:b", state: "done" }), one({ kind: "app_decided", packageId: "x" })].map(waits)).toEqual([false, false, false, false]);
  // Their bot's task is the bot's to do, until the bot waits for them; a decision is the answer they waited for.
  expect([one({ kind: "task_assigned", taskId: "t_1", assignee: "bot:u/helper" }), one({ kind: "assigned_plan_revision_decided", taskId: "t_1" }), one({ kind: "task_work", taskId: "t_1", assignee: "bot:u/helper", state: "waiting_owner" })].map(waits)).toEqual([false, false, true]);
  expect([one({ kind: "task_assigned", taskId: "t_1", assignee: "user:u" }), one({ kind: "review_requested", taskId: "t_1" }), one({ kind: "assigned_plan_changes", taskId: "t_1" }), one({ kind: "app_review", packageId: "x" })].map(waits)).toEqual([true, true, true, true]);
  expect(waits(said({ title: "comments:dev.mini.canvas:b1", body: "@{user:u} over to you: the last page" }))).toBe(true);
  // The same words in a channel hand over nothing, and an item handed to someone else is not theirs.
  expect(waits(said({ body: "@{user:u} over to you: the last page" }))).toBe(false);
  expect(waits(said({ title: "comments:dev.mini.canvas:b1", body: "@{user:ben} over to you." }))).toBe(false);
});

it("holds an unread mention by the narrowest mute that covers it, and leaves the rest", () => {
  const read = { ...said({ id: "n2", readAt: 9 }) }, other = said({ id: "n3", conversationId: "cv_2", projectId: null });
  const all = [said(), read, other, one({ id: "n4", kind: "task_assigned", taskId: "t_1", assignee: "user:u" })];
  expect(keepBack(all, [], me).heard).toEqual(all);
  const thing = keepBack(all, [mute(), mute({ kind: "project", id: "p_1", title: "Launch" })], me);
  expect(thing.heard.map((i) => i.note.id)).toEqual(["n2", "n3", "n4"]);
  expect([...thing.held]).toEqual([[muteKey(mute()), [all[0]]]]);
  // A workspace covers its projects.
  const ws = mute({ kind: "workspace", id: "ws_1", title: "Design" });
  expect(keepBack(all, [ws], me).held.get(muteKey(ws))?.map((i) => i.note.id)).toEqual(["n1", "n3"]);
  // Another organisation's mute says nothing here.
  expect(keepBack(all, [mute({ org: "org_2" })], me).heard).toHaveLength(4);
});

it("counts what it kept back", () => {
  expect([0, 1, 4].map(heldWords)).toEqual(["Nothing new", "1 update", "4 updates"]);
});
