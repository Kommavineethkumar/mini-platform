// @vitest-environment happy-dom
// A teammate's question with answers to pick: the row shows the question and its answers as buttons, a press picks one as a press in
// the discussion does, and nothing is picked of a question that is closed or is not what it was.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { HostError, api } from "../api/client";
import { resetAnswersForTests } from "../state/inboxAnswer";
import { inboxItems, inboxOpen } from "../state/inbox";
import { toItems } from "../state/inboxLogic";
import { resetDiscussionsForTests } from "../state/itemDiscussions";
import { entryValue } from "../state/itemDiscussionsLogic";
import { momentTaps } from "../state/sharedItems";
import { apps, contexts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

const room = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<typeof import("../state/coreRooms")>()), readCoreRoom: room.read, writeCoreRoom: room.write }));

const ONE = "@{user:u} Blue or green?\n1. Blue\n2. Green", MANY = `${ONE}\nPick one or several.`;
let count = 0;
const note = (body: string, n = 1): OrgNotification => ({ id: `m${++count}`, sender: "Ana", kind: "message", conversationId: `cv_${n}`, messageId: `ms_${n}`, title: discussionTitle("dev.mini.canvas", `c_${n}`), body, question: true, workspaceId: "ws_1", projectId: null, createdAt: Date.now() - (n - 1) * 1000, readAt: null });
const at = { account: "a", org: "o", workspace: "a/ws_1" };
const entry = (id: string, by: string, value: unknown, seq = 1): CoreEntry => ({ id, seq, by, at: Date.now(), value }) as unknown as CoreEntry;

let root: HTMLElement, sent: string, gets: string[];
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const maybe = (words: string) => [...panel().querySelectorAll("button")].find((b) => b.textContent === words);
const press = (words: string) => act(() => must(maybe(words)).click());
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 4)); });
const show = async (n: OrgNotification, ...more: OrgNotification[]) => {
  sent = n.body; gets = [];
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string) => {
    if (method === "GET") gets.push(path);
    if (path.includes("/messages")) return { messages: [{ id: "ms_1", conversation: "cv_1", seq: 7, from: "user:ana", subject: "question", body: sent, mentions: sent.includes("Does this look good?") ? ["user:u"] : [], hops: 0, at: Date.now() }] };
    return method === "GET" ? { notifications: [n, ...more] } : {};
  }) as unknown as typeof api.portal);
  inboxItems.value = toItems("a", "o", "Acme", [n, ...more]);
  act(() => render(h(InboxButton, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
};
const team = (role: string) => {
  contexts.value = { local: [], active: at, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role, workspaces: [{ id: "a/ws_1", name: "Design", role, projects: [] }] }] }] } as never;
};

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({}));
  room.read.mockReset().mockResolvedValue({ entries: [] });
  room.write.mockReset().mockImplementation(async (_s: unknown, _r: unknown, _x: unknown, ops: unknown[]) => ({ applied: ops }));
  team("member");
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); resetAnswersForTests(); contexts.value = null; apps.value = []; inboxItems.value = []; vi.restoreAllMocks(); });

it("shows the question with its answers as buttons, and a press picks one", async () => {
  await show(note(ONE));
  const words = panel().textContent ?? "";
  expect(words).toContain("Waiting on you");
  expect(words).toContain("Blue or green?");
  expect(words).not.toMatch(/1\. Blue|@you|Got it/);
  expect(words).toContain("Everyone in Design sees who picked what.");
  press("Green");
  await settle();
  expect(room.write).toHaveBeenCalledTimes(1);
  expect(room.write.mock.calls[0]).toEqual([expect.objectContaining({ kind: "workspace", key: "w:a/o/a/ws_1" }), "picks", expect.stringMatching(/^inbox-[\w-]+$/), [{ op: "set", id: "pick:ms_1:u", value: { v: 1, conversation: "cv_1", place: 7, picks: [1] } }]]);
  expect(panel().textContent).toContain("You picked Green");
  expect(maybe("Blue")).toBeUndefined();
  expect(inboxItems.value[0].note.readAt).not.toBeNull();
});

it("says who sees a pick under the first question only, and under the next one once that is answered", async () => {
  await show(note(ONE), note("@{user:u} Tea or coffee?\n1. Tea\n2. Coffee", 2), note("@{user:u} Which days?\n1. Mon\n2. Tue\nPick one or several.", 3));
  const lines = () => [...panel().querySelectorAll(".inbox-picks > p")].map((p) => { const c = p.cloneNode(true) as HTMLElement; for (const hidden of c.querySelectorAll(".sr-only")) hidden.remove(); return p.matches(".sr-only") ? "" : c.textContent; });
  expect(lines()).toEqual(["Everyone in Design sees who picked what.", "", "Pick one or several. "]);
  // Every question still says it to a screen reader.
  for (const g of panel().querySelectorAll(".inbox-picks")) expect(document.getElementById(must(g.getAttribute("aria-describedby")))?.textContent).toContain("Everyone in Design sees who picked what.");
  press("Green");
  await settle();
  expect(lines()).toEqual(["Everyone in Design sees who picked what.", "Pick one or several. "]);
});

it("tells the team's rules what was said of a look", async () => {
  const heard: unknown[] = [], tap = (i: { appId: string; key: string; title: string }, m: unknown) => { heard.push([i.appId, i.key, i.title, m]); };
  const id = discussionEntryId("dev.mini.canvas", "c_1"), ana = { id: "ana", name: "Ana" };
  room.read.mockImplementation(async (_s: unknown, name: string) => ({ head: 1, gone: [], entries: name === "items" ? [entry(id, "ana", entryValue({ id, app: "dev.mini.canvas", key: "c_1", title: "Launch map", conversation: "cv_1", count: 1, lastSeq: 7, lastAt: 1, last: ana } as never))] : [] }));
  momentTaps.add(tap);
  await show(note("@{user:u} Does this look good?\n1. Looks good\n2. Needs changes"));
  press("Needs changes…"); await settle();
  expect(room.write).not.toHaveBeenCalled();
  // Nothing has to be written with it.
  press("Send"); await settle();
  momentTaps.delete(tap); resetDiscussionsForTests();
  expect(heard).toEqual([["dev.mini.canvas", "c_1", "Launch map", { m: "changes" }]]);
});

const CONVERSATION = { id: "cv_1", org: "o", kind: "channel", scope: { kind: "workspace", id: "ws_1" }, members: ["user:ana", "user:u"], createdBy: "user:ana", createdAt: 1, lastAt: 1, head: 7, mine: [] };
it("asks what should change at once, and picks first, so the words go with an answer", async () => {
  await show(note("@{user:u} Does this look good?\n1. Looks good\n2. Needs changes"));
  const calls: string[] = [], portal = vi.mocked(api.portal), was = must(portal.getMockImplementation());
  let fails = true;
  room.write.mockImplementation(async (_s: unknown, _r: unknown, _x: unknown, ops: unknown[]) => { calls.push("pick"); return { applied: ops }; });
  portal.mockImplementation((async (...a: Parameters<typeof api.portal>) => {
    if (a[1] === "POST" && a[2].endsWith("/messages")) { if (fails) { fails = false; throw new Error("No connection"); } calls.push((a[3] as { body: string }).body); return {}; }
    return a[2].endsWith("/conversations/cv_1") ? { conversation: CONVERSATION } : was(...a);
  }) as unknown as typeof api.portal);
  press("Needs changes…"); await settle();
  const box = must(panel().querySelector("textarea"));
  expect(box.placeholder).toBe("What should change? (optional)");
  act(() => { box.value = "The title is too small"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  press("Send"); await settle();
  // The answer is given; the words did not go and are still there to send.
  expect(calls).toEqual(["pick"]);
  expect(panel().querySelector("textarea")?.value).toBe("The title is too small");
  press("Send"); await settle();
  expect(calls).toEqual(["pick", "pick", expect.stringMatching(/^@\{user:ana\} The title is too small$/)]);
  expect(panel().textContent).toContain("Said what should change");
});

it("chooses several first and sends them together", async () => {
  await show(note(MANY));
  expect(must(maybe("Send")).disabled).toBe(true);
  press("Green"); press("Blue");
  expect(must(maybe("Blue")).getAttribute("aria-pressed")).toBe("true");
  expect(room.write).not.toHaveBeenCalled();
  press("Send");
  await settle();
  expect(room.write.mock.calls[0][3][0].value.picks).toEqual([0, 1]);
  expect(panel().textContent).toContain("You picked Blue and Green");
});

it("says what came of a question that was closed, and picks nothing", async () => {
  room.read.mockResolvedValue({ entries: [entry("pick:ms_1:ben", "ben", { v: 1, conversation: "cv_1", place: 7, picks: [0] }), entry("ask:ms_1", "ana", { v: 1, conversation: "cv_1", place: 7, closed: 1 }, 2)] });
  await show(note(ONE));
  press("Green");
  await settle();
  expect(gets.some((g) => g.endsWith("messages?since=6&limit=1"))).toBe(true);
  expect(room.write).not.toHaveBeenCalled();
  expect(panel().textContent).toContain("This question is closed. Blue has the most: 1 of 1 person.");
  expect(maybe("Green")).toBeUndefined();
  // It stays where it was, to be read.
  expect(inboxItems.value[0].note.readAt).toBeNull();
  expect(document.activeElement?.getAttribute("data-inbox-row")).toBe(inboxItems.value[0].key);
});

it("picks nothing of a question that changed, and says when a pick did not go", async () => {
  await show(note(ONE));
  sent = ONE.replace("Green", "Red");
  press("Green");
  await settle();
  expect(room.write).not.toHaveBeenCalled();
  expect(panel().textContent).toContain("The question is not what it was.");
  sent = ONE;
  room.write.mockRejectedValue(new HostError(403, { code: "forbidden", message: "Not allowed." } as never));
  press("Green");
  await settle();
  expect(panel().textContent).toContain("Not picked.");
  expect(must(maybe("Green")).disabled).toBe(false);
});

it("leaves the whole question as text for whoever may only read", async () => {
  team("viewer");
  await show(note(ONE));
  expect(maybe("Green")).toBeUndefined();
  expect(panel().textContent).toContain("2. Green");
});
