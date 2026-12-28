import { expect, it } from "vitest";
import { canHelpBody, handoverBody, remindBody, stuckBody, takeBackBody, trackBody } from "@mini/briefs/handover";
import type { MailItem, Message, OrgNotification } from "@mini/types";
import { discussionTitle } from "@mini/types/itemDiscussion";
import { handoverBody as itemHandover } from "./itemThreadLogic";
import { itemLine } from "@mini/sdk/conversations";
import { answerBody, answersFor, arrived, commentTarget, givenTarget, handedOver, haveBody, isQuestion, linesOfTalk, linesOfTask, linkedIn, messageTarget, pickable, plainWords, requestIn, saidIn, askedOf, followedTarget, taskIn } from "./inboxAnswerLogic";

const base = { id: "n1", sender: "Ana", title: "Plan", workspaceId: "ws_1", projectId: null, createdAt: 100, readAt: null };
type Msg = Extract<OrgNotification, { kind: "message" }>;
type Task = Extract<OrgNotification, { kind: "task" }>;
const msg = (body: string, title = "general"): Msg => ({ ...base, kind: "message", conversationId: "cv_1", messageId: "ms_1", title, body });
const task = (body: string): Task => ({ ...base, kind: "task", taskId: "t_1", commentId: "c_1", body });
const given = { ...base, kind: "task_assigned", taskId: "t_1", assignee: "user:me", body: "" } as unknown as OrgNotification;
const conv = (o: Partial<MailItem> = {}): MailItem => ({ id: "cv_1", org: "o", kind: "channel", scope: { kind: "org", id: "o" }, members: ["user:me", "user:ana"], createdBy: "user:ana", createdAt: 0, head: 1, lastAt: 0, mine: [], unread: 0, title: "general", names: { "user:ana": "Ana Diaz" }, ...o });
const wrote = (from: string): Message => ({ id: "ms_1", conversation: "cv_1", seq: 1, from, body: "", mentions: [], hops: 0, at: 1 }) as Message;
const comment = (id: string, by: string, body: string, o: { createdAt?: number; from?: string | null; thread?: { parentId: string | null } | null } = {}) => ({ id, author: { id: by, name: by === "ana" ? "Ana Diaz" : "Me" }, from: null, body, createdAt: 50, thread: null, ...o });

const FOLLOW = "mini://open?app=dev.mini.teamboard&item=task%3At_9&ws=ws_1&prj=prj_1";
const followed = (words: string, title = "the task “Logo”", link = FOLLOW): Msg => msg(`${words}\n${link}`, title);

it("knows the task that a message of the Board is about, and answers it there", () => {
  expect(taskIn(followed("@{user:me}: Moved from To do to Doing."))).toBe("t_9");
  // Any other channel or link, a task of nobody's team and a key that is no task's are answered as any message.
  for (const n of [followed("Hi", "general"), followed("Hi", "the task “Logo”", FOLLOW.replace("teamboard", "notes")), followed("Hi", "the task “Logo”", FOLLOW.replace("&ws=ws_1&prj=prj_1", "")), followed("Hi", "the task “Logo”", FOLLOW.replace("task%3At_9", "all")), followed("Hi", "the task “Logo”", FOLLOW.replace("t_9", "t%2F9")), msg("Hi", "the task “Logo”")]) expect(taskIn(n)).toBeNull();
  const to = followedTarget(followed("Hi"), "ana", "me");
  expect(to).toEqual({ to: { id: "ana", name: "Ana" }, reads: "Ana is told. Everyone on the board can read it." });
  expect(answerBody(followed("Hi"), to, "Thanks")).toBe("@{ana} Thanks");
  expect(followedTarget(followed("Hi"), "me", "me").to).toBeUndefined();
});

it("asks whether finished work is what the reader asked for only when the Board asked them", () => {
  const ask = "Finished: moved from Doing to Done. Is this what you needed?";
  expect(askedOf(followed(`@{user:me}: ${ask}`), "me")).toEqual({ asks: "fit", note: "Is this what you needed?" });
  expect(answersFor(followed(`@{user:me}: ${ask}`), "me")).toMatchObject({ fit: true, reply: true, take: false });
  expect(saidIn(followed(`@{user:me}: ${ask}`), "me")).toBe("Is this what you needed?");
  for (const n of [followed(`@{user:zed}: ${ask}`), followed("@{user:me}: Finished: moved from Doing to Done."), msg(`@{user:me}: ${ask}`), followed(`@{user:me}: ${ask}`, "general")]) expect([askedOf(n, "me"), answersFor(n, "me").fit]).toEqual([null, undefined]);
});

it("shows names, never ids", () => {
  expect(plainWords("@{user:me} ask @{bot:x} or\n@{zed}", "me")).toBe("@you ask @bot or @teammate");
  expect(plainWords("@{user:zed} hi", "me", () => "Zed")).toBe("@Zed hi");
  const card = itemLine({ kind: "task", id: "tsk_1" });
  expect(plainWords(`@{user:me}\n${card}`, "me")).toBe("@you Shared a task");
  expect(plainWords(`@{user:me} can you look?\n${card}`, "me")).toBe("@you can you look?");
});

it("knows an item handed over in its discussion, and only when it is for the reader", () => {
  const title = discussionTitle("dev.mini.notes", "n_1");
  expect(handedOver(msg(itemHandover("me", "Numbers are in"), title), "me")).toEqual({ note: "Numbers are in" });
  expect(handedOver(msg(itemHandover("me", ""), title), "me")).toEqual({ note: "" });
  expect(handedOver(msg(itemHandover("zed", "cc @{user:me}"), title), "me")).toBeNull();
  expect(handedOver(msg(itemHandover("me", "Look"), "general"), "me")).toBeNull(); // the same words in a channel are just words
  expect(handedOver(msg(itemHandover("me", "Look"), title), undefined)).toBeNull();
});

it("knows a task handed over with a note", () => {
  const n = task(handoverBody("me", { stands: "Half done", next: "Send it" }));
  expect(handedOver(n, "me")?.note).toContain("Half done");
  expect(handedOver(n, "zed")).toBeNull();
  expect(saidIn(n, "me")).toBe("Where it stands: Half done What is next: Send it");
});

it("offers a reply to words and I have this for what was given", () => {
  expect(answersFor(msg("hi"), "me")).toEqual({ reply: true, take: false, back: false, nod: "Got it" });
  expect(answersFor(given, "me")).toEqual({ reply: true, take: true, back: false });
  expect(answersFor(given, "zed")).toEqual({ reply: false, take: false, back: false });
  expect(answersFor({ ...given, kind: "review_requested" } as OrgNotification, "me")).toEqual({ reply: false, take: false, back: false });
  expect(answersFor(msg("hi"), undefined).reply).toBe(false);
  expect(answersFor(task("Can I have this back? @{me}"), "me")).toEqual({ reply: true, take: true, back: true });
  expect(answersFor(task("Can I have this back? @{zed}"), "me").back).toBe(false);
  for (const body of ["Not finished yet. @{me}\nThe back is blank", "Sent back. @{me}\nNo prices"]) expect(answersFor(task(body), "me"), body).toEqual({ reply: true, take: true, back: false });
  expect(answersFor(task("Ready for review. @{me}\nThe second page"), "me")).toEqual({ reply: true, take: false, back: false, good: true });
  expect(answersFor(task("Ready for review. @{zed} and @{me}"), "zed").good).toBe(true);
  expect(answersFor(task("Ready for review. @{zed}\ncc @{me}"), "me").good).toBeUndefined();
  expect(answersFor(task("@{me} How is this going?"), "me")).toEqual({ reply: true, take: false, back: false, how: true });
  expect([answersFor(task("@{zed} How is this going?"), "me").how, answersFor(task("@{me} How is this going? Well?"), "me").how, answersFor(msg("@{me} How is this going?"), "me").how]).toEqual([undefined, undefined, undefined]);
  const nod = (body: string) => answersFor(task(body), "me").nod;
  expect([nod("@{me} the room is booked"), nod("Finished. @{me}\nIt is printed"), nod("Looks good. @{me}"), nod(trackBody("me")), nod(takeBackBody("me"))]).toEqual(["Got it", "Thanks", "Thanks", "Got it", "Got it"]);
  for (const asks of ["Can I have this back? @{me}", "Ready for review. @{me}", "Handed over to @{me}.", "I have this. @{me}", "Giving this back. @{me}", stuckBody("me", "no paper")]) expect(nod(asks), asks).toBeUndefined();
  expect(nod("@{me} is it booked?")).toBeUndefined();
  expect([msg("hi"), msg("Is 3 fine? "), msg("hi", "canvas:r1"), msg("hi", "comments:dev.mini.canvas:c1")].map((n) => answersFor(n, "me").nod)).toEqual(["Got it", undefined, undefined, undefined]);
});

it("names the writer in a channel, not in a direct message, and says who can read it", () => {
  const n = msg("hi"), t = messageTarget(n, conv(), [wrote("user:ana")], "me");
  expect(t).toEqual({ to: { id: "ana", name: "Ana Diaz" }, closed: undefined, reads: "Ana Diaz is told. Everyone in general can read it." });
  expect(answerBody(n, t, " Yes \n")).toBe("@{user:ana} Yes");
  const dm = messageTarget(n, conv({ kind: "dm" }), [wrote("user:ana")], "me");
  expect(dm).toMatchObject({ to: undefined, reads: "Ana reads it in your direct messages." });
  expect(answerBody(n, dm, "Yes")).toBe("Yes");
});

it("does not mention a bot, someone who left, or a writer it cannot see", () => {
  for (const said of [[wrote("bot:helper")], [wrote("user:gone")], []]) expect(messageTarget(msg("hi"), conv(), said, "me").to).toBeUndefined();
});

it("says when a conversation goes to another organisation, and when it cannot be written in", () => {
  expect(messageTarget(msg("hi"), conv({ members: ["user:me", "user:ana", "user:joe@other.example"] }), [wrote("user:ana")], "me").reads).toContain("It also goes to other.example.");
  expect(messageTarget(msg("hi"), conv({ members: ["user:ana"] }), [wrote("user:ana")], "me").closed).toBe("You can read this conversation but not write in it.");
  expect(messageTarget(msg("hi", discussionTitle("dev.mini.notes", "n_1")), conv({ title: discussionTitle("dev.mini.notes", "n_1") }), [wrote("user:ana")], "me").reads).toBe("Ana Diaz is told. Everyone who can open the item can read it.");
});

it("answers a comment under it, and says so when the comment is gone", () => {
  const n = task("hi @{me}"), t = commentTarget(n, [comment("c_1", "ana", "hi @{me}")], "me");
  expect(t).toMatchObject({ to: { id: "ana", name: "Ana Diaz" }, parentId: "c_1", taken: false });
  expect(answerBody(n, t, "On it")).toBe("@{ana} On it");
  expect(commentTarget(n, [], "me").closed).toBe("This comment is no longer on the task.");
});

it.each(["Can I have this back? @{me}", "Not finished yet. @{me}\nThe back is blank"])("I have this answers %j only when it was said after it", (body) => {
  const n = task(body), asked = { ...comment("c_1", "ana", n.body), createdAt: 5 };
  const have = (at: number) => ({ ...comment("c_2", "me", "I have this. @{ana}"), createdAt: at });
  expect(commentTarget(n, [have(1), asked], "me").taken).toBe(false);
  expect(commentTarget(n, [asked, have(9)], "me").taken).toBe(true);
  expect(haveBody(n, commentTarget(n, [asked], "me"))).toBe("I have this. @{ana}");
});

it("answers an offer of help under it, and has no thumbs up for it", () => {
  const n = task(canHelpBody("me")), t = commentTarget(n, [comment("c_1", "ana", n.body)], "me");
  expect(answersFor(n, "me")).toEqual({ reply: true, take: false, back: false });
  expect([t.parentId, answerBody(n, t, "Yes please")]).toEqual(["c_1", "@{ana} Yes please"]);
});

it("offers for a reminder what the ask itself offers, and only to who is reminded", () => {
  expect(answersFor(task(remindBody("me", "look")), "me")).toEqual({ reply: true, take: false, back: false, good: true });
  expect(answersFor(task(remindBody("me", "answer")), "me")).toEqual({ reply: true, take: true, back: false });
  expect(answersFor(task(remindBody("me", "decision")), "me")).toEqual({ reply: true, take: false, back: false });
  for (const about of ["look", "answer"] as const) expect(answersFor(task(remindBody("zed", about)), "me")).toEqual({ reply: true, take: false, back: false, nod: "Got it" });
});

it("sends the answer to a reminder to the newest ask its writer made of the reader", () => {
  const at = (id: string, by: string, body: string, createdAt: number, from: string | null = null) => comment(id, by, body, { createdAt, from });
  const look = task(remindBody("me", "look")), again = at("c_1", "ana", look.body, 20), ready = "Ready for review. @{me}";
  const asks = [at("a_1", "ana", ready, 1), at("a_2", "ana", `${ready}\nPage two`, 5), at("a_3", "zed", ready, 7), at("a_4", "ana", "Ready for review. @{zed}\ncc @{me}", 8), at("a_5", "ana", ready, 9, "bot:ana/helper"), again, at("a_6", "ana", ready, 30)];
  expect(commentTarget(look, asks, "me")).toMatchObject({ to: { id: "ana" }, parentId: "a_2", taken: false });
  // An older "Looks good" was for the round before; one given since the ask settles it.
  expect(commentTarget(look, [...asks, at("g", "me", "Looks good. @{ana}", 3)], "me").taken).toBe(false);
  expect(commentTarget(look, [...asks, at("g", "me", "Looks good. @{ana}", 12)], "me").taken).toBe(true);
  const over = task(remindBody("me", "answer")), given = [at("h_1", "ana", handoverBody("me", { next: "Print" }), 4), at("c_1", "ana", over.body, 20)];
  expect(commentTarget(over, given, "me")).toMatchObject({ parentId: "h_1", taken: false });
  expect(commentTarget(over, [...given, at("t", "me", "I have this. @{ana}", 12)], "me").taken).toBe(true);
});

it("takes only a reply to a reminder whose ask is gone, or that a bot wrote", () => {
  const n = task(remindBody("me", "look")), ask = comment("a_1", "ana", "Ready for review. @{me}", { createdAt: 1 });
  for (const all of [[comment("c_1", "ana", n.body)], [ask, comment("c_1", "ana", n.body, { from: "bot:ana/helper" })]]) {
    const t = commentTarget(n, all, "me");
    expect([t.parentId, t.closed, t.moved]).toEqual(["c_1", undefined, "What was asked is no longer on the task. Reply, or open the task."]);
  }
  const no = task(remindBody("me", "decision"));
  expect(commentTarget(no, [comment("c_1", "ana", no.body)], "me")).toMatchObject({ parentId: "c_1", moved: undefined });
});

it("takes a task only while it is still the reader's", () => {
  const t = givenTarget(given, { assignee: "user:me", assignedBy: "user:ana" }, [], "me");
  expect(t).toMatchObject({ to: { id: "ana", name: "Ana" }, taken: false });
  expect(haveBody(given, t)).toBe("I have this. @{ana}");
  expect(givenTarget(given, { assignee: "user:zed", assigneeLabel: "Zed" }, [], "me").closed).toBe("Zed has this task now.");
  expect(givenTarget(given, { assignee: null }, [], "me").closed).toBe("This task is no longer with you.");
  expect(givenTarget(given, { assignee: "user:me", assignedBy: "user:me" }, [], "me").to).toBeUndefined();
});

it("answers the hand-over note where there is one, and knows it was already taken", () => {
  const note = comment("c_1", "ana", handoverBody("me", { next: "Send it" }), { createdAt: 101 });
  const task = { assignee: "user:me", assignedBy: "user:ana" };
  expect(givenTarget(given, task, [note], "me")).toMatchObject({ parentId: "c_1", taken: false });
  expect(givenTarget(given, task, [note, comment("c_2", "me", "I have this. @{ana}", { createdAt: 120, thread: { parentId: "c_1" } })], "me").taken).toBe(true);
});

it("finds an answer that arrived although its reply was lost", () => {
  const sent = { body: "@{ana} Yes", known: ["c_1"] };
  expect(arrived([comment("c_2", "me", "@{ana} Yes")], "me", sent)).toBe(true);
  expect(arrived([comment("c_1", "me", "@{ana} Yes")], "me", sent)).toBe(false); // said before, not this one
  expect(arrived([comment("c_2", "ana", "@{ana} Yes")], "me", sent)).toBe(false);
});

it("shows the lines around the one answered: three before, two after, no notices, nothing when it stands alone", () => {
  const say = (seq: number, from: string, body: string, o = {}): Message => ({ ...wrote(from), id: `ms_${seq}`, seq, body, ...o }) as Message;
  const talk = [say(7, "user:ana", "g"), say(1, "user:me", "a"), say(2, "user:ana", "b @{user:me}"), say(3, "system:federation", "not delivered", { notice: { code: "not_delivered", message: "ms_2", to: [], reasons: [] } }), say(4, "user:zed", "d"), say(5, "bot:zed/helper", ""), say(6, "user:ana", "f"), say(8, "user:me", "h"), say(9, "user:me", "i")];
  const at = { ...msg(""), messageId: "ms_6" };
  expect(linesOfTalk(at, conv(), talk, "me")).toEqual([
    { id: "ms_1", who: "You", words: "a" }, { id: "ms_2", who: "Ana Diaz", words: "b @you" }, { id: "ms_4", who: "Someone", words: "d" },
    { id: "ms_6", who: "Ana Diaz", words: "f", here: true }, { id: "ms_7", who: "Ana Diaz", words: "g" }, { id: "ms_8", who: "You", words: "h" },
  ]);
  expect(linesOfTalk(at, conv(), [talk[6]], "me")).toEqual([]);
  expect(linesOfTalk({ ...at, messageId: "ms_gone" }, conv(), talk, "me")).toEqual([]);
});

it("shows a task's last comments, or those around the one that names the reader", () => {
  const all = [comment("c_2", "me", "two", { createdAt: 2 }), comment("c_1", "ana", "one", { createdAt: 1 }), comment("c_3", "ana", "@{me} three", { createdAt: 3 }), comment("c_4", "me", "done", { createdAt: 4, from: "bot:me/helper" })];
  expect(linesOfTask(all, "me").map((l) => `${l.who}: ${l.words}`)).toEqual(["You: two", "Ana Diaz: @you three", "Me: done"]);
  expect(linesOfTask(all, "me", "c_3").map((l) => [l.words, !!l.here])).toEqual([["one", false], ["two", false], ["@you three", true], ["done", false]]);
  expect(linesOfTask([], "me")).toEqual([]);
});

it("knows the place a message is about by the link on its last line, and a request by its channel", () => {
  const link = "mini://open?app=dev.mini.notes&item=n_1%23read&ws=ws_1", read = "a request to read the note “Plan”";
  expect(linkedIn(msg(`Please read “Plan”: @{user:me}\n${link}`))).toEqual({ link: { app: "dev.mini.notes", key: "n_1#read", workspace: "ws_1" }, words: "Please read “Plan”: @{user:me}" });
  for (const no of [`look at ${link}`, link, `${link}\nthanks`, `look\n${link} please`, "look\nhttps://example.com"]) expect(linkedIn(msg(no))).toBeNull();
  expect(linkedIn(task(`look\n${link}`))).toBeNull();
  expect(requestIn(msg(`Please\n${link}`, read))).toEqual({ to: "read", what: "the note “Plan”" });
  expect([requestIn(msg("Please", read)), requestIn(msg(`Please\n${link}`, "requests"))]).toEqual([null, null]);
  expect(saidIn(msg(`Please read “Plan”: @{user:me}\n${link}`), "me")).toBe("Please read “Plan”");
});

it("offers answers to pick only for a question in an item's discussion that has them all", () => {
  const body = "@{user:me} Blue or green?\n1. Blue\n2. Green", about = discussionTitle("dev.mini.canvas", "c_1");
  const asked = { ...msg(body, about), question: true as const };
  expect(pickable(asked)).toEqual({ text: "@{user:me} Blue or green?", answers: ["Blue", "Green"], several: false });
  expect(isQuestion({ ...asked, body: "@{user:me} Pick a color\n1. Blue\n2. Green" })).toBe(true);
  for (const no of [msg(body, about), { ...asked, title: "general" }, { ...asked, workspaceId: null }, { ...asked, body: "Blue or green?" }]) expect(pickable(no as OrgNotification)).toBeNull();
});
