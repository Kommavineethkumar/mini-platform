// @vitest-environment happy-dom
// What in the inbox the paired phone can answer (state/phoneInbox.ts). The Portal is a table of answers here.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import type { TeamPress } from "../../../../apps/remote/src/teamcard";
import { api } from "../api/client";
import { must } from "../testSupport";
import { inboxItems, markInboxRead } from "./inbox";
import { discussionTitle } from "@mini/types/itemDiscussion";
import { answerAt, resetAnswersForTests, typeAnswer } from "./inboxAnswer";
import { toItems } from "./inboxLogic";
import { answerInbox, inboxWaiting, saidEntry } from "./phoneInbox";
import { __resetPhoneTeamForTests, phoneTeamDigest, takeTeamFromPhone } from "./phoneTeam";
import { contexts } from "./store";

vi.mock("./inbox", async (orig) => ({ ...(await orig<typeof import("./inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}), markInboxRead: vi.fn(async () => {}) }));

const room = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), readCoreRoom: room.read, writeCoreRoom: room.write }));

const base = { sender: "Ana", workspaceId: "ws_1", projectId: null, readAt: null };
const said = (id: string, body: string, createdAt: number, readAt: number | null = null): OrgNotification => ({ ...base, readAt, id, kind: "message", conversationId: "cv_1", messageId: "ms_1", title: "general", body, createdAt });
const given = (id: string, createdAt: number) => ({ ...base, id, kind: "task_assigned", taskId: "t_1", assignee: "user:u", title: "Ship it", body: "", createdAt }) as unknown as OrgNotification;
const conversation = { id: "cv_1", org: "org_1", kind: "channel", scope: { kind: "org", id: "org_1" }, title: "general", members: ["user:u", "user:ana"], names: { "user:ana": "Ana Diaz" }, createdBy: "user:ana", createdAt: 0, lastAt: 0, head: 1, mine: [], unread: 0 };
const wrote = { id: "ms_1", conversation: "cv_1", seq: 1, from: "user:ana", body: "hi", mentions: [], hops: 0, at: 1 };

let calls: { method: string; path: string; body?: unknown }[], down: boolean;
const posted = () => calls.filter((c) => c.method === "POST");
const show = (...notes: OrgNotification[]) => { inboxItems.value = toItems("acct_1", "org_1", "Acme", notes); };
const row = (id: string) => must(inboxWaiting.value.find((s) => s.view.item.note.id === id));
const press = (id: string, what: TeamPress, text?: string) => answerInbox(row(id), { team: 1, item: "x", press: what, cmd: "c", ...(text ? { text } : {}) });

beforeEach(() => {
  calls = []; down = false;
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body });
    if (down) throw new Error("offline");
    if (path.includes("/messages")) return method === "POST" ? { message: { ...wrote, id: "ms_2", seq: 2, from: "user:u" } } : { messages: [wrote] };
    if (path.includes("/conversations/")) return { conversation };
    return path === "tasks/t_1" ? { task: { assignee: "user:u", assignedBy: "user:ana" }, comments: [] } : {};
  }) as typeof api.portal);
  contexts.value = { local: [], accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acct_1/ws_1", name: "Design", role: "member", projects: [] }] }] }], active: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } } as never;
});
afterEach(() => { contexts.value = null; inboxItems.value = []; resetAnswersForTests(); __resetPhoneTeamForTests(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("is what is unread and can be answered, what waits on the person first, with no id in it", () => {
  show({ ...said("n5", "@{user:u} it is on the third floor", 30), conversationId: "cv_5", title: "rooms" } as OrgNotification, said("n1", "@{user:u} is 3 PM fine?", 20), given("n2", 10), { ...said("n3", "old", 5, 6), conversationId: "cv_2" } as OrgNotification);
  const entries = inboxWaiting.value.map(saidEntry);
  expect(entries).toMatchObject([{ kind: "said", who: "Ana", did: "asked you in", title: "general", words: "Is 3 PM fine?", reply: true, read: true }, { kind: "said", who: "Ana", title: "Ship it", take: true }, { kind: "said", title: "rooms", reply: true, read: true }]);
  expect(entries[1]).not.toHaveProperty("read");
  for (const no of ["cv_1", "ms_1", "t_1", "n1", "acct_1", "org_1"]) expect(JSON.stringify(entries)).not.toContain(no);
});
it("leaves the phone out of it for a guest of the organisation, who may only read", () => {
  show(said("n1", "@{user:u} is 3 PM fine?", 20), given("n2", 10));
  expect(inboxWaiting.value.length).toBe(2);
  contexts.value = JSON.parse(JSON.stringify(contexts.value).replace('"role":"member"', '"role":"guest"'));
  expect(inboxWaiting.value).toEqual([]);
});
it("says who would read a reply once asked, and sends one that names who wrote, leaving what is typed on the computer out of it", async () => {
  show(said("n1", "@{user:u} is 3 PM fine?", 20));
  expect(saidEntry(row("n1"))).not.toHaveProperty("reads");
  expect(await press("n1", "look")).toBeNull();
  expect(saidEntry(row("n1")).reads).toBe("Ana Diaz is told. Everyone in general can read it.");
  typeAnswer(row("n1").view.item.key, "half a thou");
  expect(await press("n1", "answer", "Yes\nRoom 2")).toEqual({ ok: true, say: "Ana has your reply." });
  expect(posted()).toHaveLength(1);
  expect(posted()[0].body).toMatchObject({ body: "@{user:ana} Yes\nRoom 2", replyTo: "ms_1" });
  expect(inboxWaiting.value).toEqual([]);
});
it("sends a reply to the words it was begun under, also when a teammate wrote more there meanwhile, and keeps what is new", async () => {
  show(said("n1", "@{user:u} the room is booked.", 20));
  const item = must(phoneTeamDigest.value).items[0].id;
  // Cy writes in the same conversation while the reply is typed.
  show(said("n1", "@{user:u} the room is booked.", 20), { ...said("n2", "@{user:u} the lift is out.", 30), sender: "Cy", messageId: "ms_7" } as OrgNotification);
  expect(must(phoneTeamDigest.value).items).toMatchObject([{ who: "Cy", words: "The lift is out." }]);
  await takeTeamFromPhone({ team: 1, item, press: "answer", text: "Thank you", cmd: "a1" });
  expect(phoneTeamDigest.value?.last).toEqual({ cmd: "a1", ok: true, say: "Ana has your reply." });
  expect(posted()).toMatchObject([{ body: { body: "@{user:ana} Thank you", replyTo: "ms_1" } }]);
  // Only up to the words that were answered: nobody has seen Cy's yet.
  expect(vi.mocked(markInboxRead).mock.calls).toEqual([[expect.stringMatching(/n1$/), 20]]);
  // Any other press is for what stands there now, so one for the row as it was does nothing.
  await takeTeamFromPhone({ team: 1, item, press: "later", cmd: "a2" });
  expect(phoneTeamDigest.value?.last).toMatchObject({ cmd: "a2", ok: false });
  expect(must(phoneTeamDigest.value).items).toMatchObject([{ who: "Cy" }]);
});
it("tells whoever gave a task that the person has it, and does not mark it read instead", async () => {
  show(given("n2", 10));
  expect(await press("n2", "later")).toBeNull();
  expect(await press("n2", "take")).toEqual({ ok: true, say: "Ana is told that you have this." });
  expect(posted().map((c) => c.path)).toEqual(["tasks/t_1/comments"]);
});
it("says why a reply did not go, and keeps the row", async () => {
  show(said("n1", "hi", 20));
  down = true;
  expect(await press("n1", "answer", "Yes")).toMatchObject({ ok: false, say: expect.stringContaining("could not confirm") });
  expect([inboxWaiting.value.length, answerAt(row("n1").view.item.key).phase]).toEqual([1, "idle"]);
});
it("marks every update of a row read, and answers nothing it does not offer", async () => {
  show(said("n1", "hi", 20), said("n4", "hello?", 30));
  expect(await press("n4", "later")).toEqual({ ok: true, say: "Marked read." });
  expect(vi.mocked(markInboxRead)).toHaveBeenCalledTimes(2);
  expect([await press("n4", "take"), await press("n4", "open"), await press("n4", "answer")]).toEqual([null, null, null]);
  expect(posted()).toEqual([]);
});

const asked = (body: string): OrgNotification => ({ ...said("q1", body, 20), title: discussionTitle("dev.mini.canvas", "c_1"), question: true }) as unknown as OrgNotification;
const pick = (...picks: number[]) => answerInbox(row("q1"), { team: 1, item: "x", press: "pick", picks, cmd: "c" });
/** The Portal has the question as `body`, and the room these entries. */
const portalHas = (body: string, ...entries: unknown[]) => {
  room.read.mockReset().mockResolvedValue({ entries });
  room.write.mockReset().mockImplementation(async (_s: unknown, _r: unknown, _x: unknown, ops: unknown[]) => ({ applied: ops }));
  vi.spyOn(api, "portal").mockImplementation((async () => ({ messages: [{ ...wrote, seq: 7, subject: "question", body, at: Date.now() }] })) as unknown as typeof api.portal);
};
const ONE = "@{user:u} Blue or green?\n1. Blue\n2. Green";
it("gives a question's answers without their list, and picks one as the inbox does", async () => {
  show(asked(ONE)); portalHas(ONE);
  expect(saidEntry(row("q1"))).toMatchObject({ words: "Blue or green?", pick: { answers: ["Blue", "Green"], sees: "Design" } });
  expect([await pick(2), await pick(0, 1), await pick()]).toEqual([null, null, null]);
  expect(room.write).not.toHaveBeenCalled();
  expect(await pick(1)).toEqual({ ok: true, say: "Ana sees your answer." });
  expect(room.write.mock.calls[0][3]).toEqual([{ op: "set", id: "pick:ms_1:u", value: { v: 1, conversation: "cv_1", place: 7, picks: [1] } }]);
  expect(inboxWaiting.value).toEqual([]);
});
it("says what came of a question that was closed meanwhile, and offers it no more", async () => {
  show(asked(ONE)); portalHas(ONE, { id: "ask:ms_1", seq: 1, by: "ana", at: Date.now(), value: { v: 1, conversation: "cv_1", place: 7, closed: 0 } });
  expect(await pick(1)).toEqual({ ok: false, say: "This question is closed." });
  expect(saidEntry(row("q1"))).toMatchObject({ over: expect.any(String) });
  expect(saidEntry(row("q1"))).not.toHaveProperty("pick");
});

const onTask = (id: string, body: string, createdAt: number) => ({ ...base, id, kind: "task", taskId: "t_1", commentId: "c_1", title: "Ship it", body, createdAt }) as unknown as OrgNotification;
/** The task with the comment the row is about, held by the person. */
const taskHas = (body: string) => vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, sent?: unknown) => {
  calls.push({ method, path, body: sent });
  return method === "GET" ? { task: { assignee: "user:u", assignedBy: "user:ana" }, comments: [{ id: "c_1", author: { id: "ana", name: "Ana Diaz" }, body, createdAt: 10 }] } : {};
}) as typeof api.portal);
it("says that it looks good to whoever asks for a look", async () => {
  const body = "Ready for review. @{u}\nThe second page.";
  show(onTask("n6", body, 10)); taskHas(body);
  expect(saidEntry(row("n6"))).toMatchObject({ good: true, reply: true, words: "The second page." });
  expect(await press("n6", "good")).toEqual({ ok: true, say: "Ana is told that it looks good to you." });
  expect(posted()).toMatchObject([{ path: "tasks/t_1/comments", body: { body: "Looks good. @{ana}", parentId: "c_1" } }]);
  expect(inboxWaiting.value).toEqual([]);
});
it("gives a task back to whoever wants it back", async () => {
  const body = "Can I have this back? @{u}";
  show(onTask("n7", body, 10)); taskHas(body);
  expect(saidEntry(row("n7"))).toMatchObject({ back: true, take: true });
  expect([await press("n7", "good"), await press("n7", "nod")]).toEqual([null, null]);
  expect(await press("n7", "back")).toEqual({ ok: true, say: "Ana has this now." });
  expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ assignee: "user:ana" });
});
it("leaves a thumbs up on words that ask nothing, and offers none under a question", async () => {
  show(said("n8", "@{user:u} the room is booked.", 20), { ...said("n9", "@{user:u} is 3 PM fine?", 30), conversationId: "cv_2", messageId: "ms_9" } as OrgNotification);
  expect(saidEntry(row("n8")).nod).toBe("Got it");
  expect(saidEntry(row("n9"))).not.toHaveProperty("nod");
  expect(await press("n8", "nod")).toEqual({ ok: true, say: "Ana can see your thumbs up." });
  expect(posted()).toMatchObject([{ path: "orgs/org_1/conversations/cv_1/messages/ms_1/reactions", body: { emoji: "👍", on: true } }]);
});
