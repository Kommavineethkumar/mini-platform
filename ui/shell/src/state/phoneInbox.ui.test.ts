// @vitest-environment happy-dom
// What in the inbox the paired phone can answer (state/phoneInbox.ts). The Portal is a table of answers here.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import type { TeamPress } from "../../../../apps/remote/src/teamcard";
import { api } from "../api/client";
import { must } from "../testSupport";
import { inboxItems, markInboxRead } from "./inbox";
import { answerAt, resetAnswersForTests, typeAnswer } from "./inboxAnswer";
import { toItems } from "./inboxLogic";
import { answerInbox, inboxWaiting, saidEntry } from "./phoneInbox";
import { contexts } from "./store";

vi.mock("./inbox", async (orig) => ({ ...(await orig<typeof import("./inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}), markInboxRead: vi.fn(async () => {}) }));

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
afterEach(() => { contexts.value = null; inboxItems.value = []; resetAnswersForTests(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it("is what is unread and can be answered, what waits on the person first, with no id in it", () => {
  show({ ...said("n5", "@{user:u} it is on the third floor", 30), conversationId: "cv_5", title: "rooms" } as OrgNotification, said("n1", "@{user:u} is 3 PM fine?", 20), given("n2", 10), { ...said("n3", "old", 5, 6), conversationId: "cv_2" } as OrgNotification);
  const entries = inboxWaiting.value.map(saidEntry);
  expect(entries).toMatchObject([{ kind: "said", who: "Ana", did: "asked you in", title: "general", words: "is 3 PM fine?", reply: true, read: true }, { kind: "said", who: "Ana", title: "Ship it", take: true }, { kind: "said", title: "rooms", reply: true, read: true }]);
  expect(entries[1]).not.toHaveProperty("read");
  for (const no of ["cv_1", "ms_1", "t_1", "n1", "acct_1", "org_1"]) expect(JSON.stringify(entries)).not.toContain(no);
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
