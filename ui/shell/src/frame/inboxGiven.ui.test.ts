// @vitest-environment happy-dom
// "Waiting on others" in the inbox: what the reader gave a teammate, and one Ask written where it is. The words are
// tested in state/inboxGivenLogic.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../api/client";
import type { OrgNotification } from "@mini/types";
import { parseCoreDoc } from "@mini/types/coreRoom";
import * as rooms from "../state/coreRooms";
import { inboxItems, inboxOpen } from "../state/inbox";
import { answerAt, resetAnswersForTests } from "../state/inboxAnswer";
import { toItems } from "../state/inboxLogic";
import { inboxGiven } from "../state/inboxGiven";
import { contexts, toasts } from "../state/store";
import { must } from "../testSupport";
import { FrameInbox } from "./Inbox";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

const HOUR = 3_600_000;
let root: HTMLElement, comments: Record<string, unknown>[], holder: string, posts: string[], reads: number, more: boolean | undefined;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const aside = () => panel().querySelector<HTMLElement>("#inbox-given");
const button = (words: string) => [...must(aside()).querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words);
const press = async (el: Element, key: string) => { act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await settle(); };
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 4)); };
const show = async () => { act(() => render(h(FrameInbox, {}), root)); act(() => { inboxOpen.value = true; }); await settle(); };
const unfold = async () => { act(() => must(must(aside()).querySelector<HTMLElement>("button[aria-expanded], summary")).click()); await settle(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); comments = []; holder = "user:ben"; posts = []; reads = 0; more = undefined;
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body?: { body: string }) => {
    if (path === "orgs/org_1/tasks/given") {
      reads++;
      return { tasks: [{ id: "t_1", title: "Send the poster", workspaceId: "ws_1", projectId: null, due: null, assignee: "user:ben", holder: { id: "ben", name: "Ben Osei" }, given: { at: Date.now() - 50 * HOUR, said: comments } }], more };
    }
    if (path === "tasks/t_1") return { task: { assignee: holder, assignedBy: "user:u" }, comments };
    if (path === "tasks/t_1/comments" && method === "POST") { posts.push(must(body).body); comments.push({ id: `c${posts.length}`, author: { id: "u", name: "U" }, body: must(body).body, createdAt: Date.now() }); return {}; }
    if (path === "tasks/t_1/comments") return { comments };
    return {};
  }) as typeof api.portal);
  contexts.value = { local: [], accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acct_1/ws_1", name: "Design", role: "member", projects: [] }] }] }], active: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } } as never;
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; inboxItems.value = []; resetAnswersForTests(); vi.restoreAllMocks(); });

it("reads the list when the inbox is open, and again when something came", async () => {
  await show();
  expect(must(aside()).textContent).toContain("Waiting on others · 1");
  const before = reads;
  act(() => { inboxItems.value = []; }); // read again after an event
  await settle();
  expect(reads).toBe(before + 1);
  act(() => { inboxOpen.value = false; });
  act(() => { inboxItems.value = []; });
  await settle();
  expect(reads).toBe(before + 1);
});

it("stands under what is new and above what was read", async () => {
  const row = (id: string, readAt: number | null): OrgNotification => ({ id, sender: "Ana", kind: "task", taskId: `t_${id}`, commentId: `c_${id}`, title: `Task ${id}`, body: "It is in the folder", workspaceId: "ws_1", projectId: null, createdAt: Date.now() - HOUR, readAt });
  await show();
  const order = () => [...panel().querySelectorAll("h3, #inbox-given")].map((e) => e.id || e.textContent);
  act(() => { inboxItems.value = toItems("acct_1", "org_1", "Acme", [row("n", null), row("r", Date.now())]); }); await settle();
  expect(order()).toEqual(["New", "inbox-given", "Earlier"]);
  await unfold();
  act(() => { inboxItems.value = toItems("acct_1", "org_1", "Acme", [row("r", Date.now())]); }); await settle();
  expect(order()).toEqual(["inbox-given", "Earlier"]);
  expect(must(aside()).textContent).toContain("Given to Ben Osei"); // it stays open while the rows around it change
});

it("says that older ones are left out when the list is full", async () => {
  await show(); await unfold();
  expect(must(aside()).textContent).not.toContain("older ones");
  more = true; act(() => { inboxItems.value = []; }); await settle();
  expect(must(aside()).textContent).toContain("These are the 1 you gave last; older ones are on their boards.");
});

it("asks where it is: words to send as they are or write over, once, and the row then says so", async () => {
  await show(); await unfold();
  expect(must(aside()).textContent).toContain("Given to Ben Osei 2 days ago, no answer yet");
  act(() => must(button("Ask")).click()); await settle();
  const field = must(must(aside()).querySelector("textarea"));
  expect([field.value, field.selectionStart, field.selectionEnd, document.activeElement === field]).toEqual(["How is this going?", 0, 18, true]);
  expect(must(aside()).querySelector(".inbox-reads")?.textContent).toBe("Ben Osei is told. Everyone on the board can read it.");
  await press(field, "Enter");
  expect(posts).toEqual(["@{ben} How is this going?"]);
  expect(must(aside()).textContent).toContain("You wrote to Ben Osei just now");
  expect([button("Ask"), must(aside()).querySelector("textarea")]).toEqual([undefined, null]);
  expect(must(aside()).contains(document.activeElement)).toBe(true);
  expect(answerAt(inboxGiven.value[0].item.key).phase).toBe("idle"); // free to be asked about another day
});

it("sends the same words again on another day", async () => {
  await show(); await unfold();
  const ask = async () => { act(() => must(button("Ask")).click()); await settle(); await press(must(must(aside()).querySelector("textarea")), "Enter"); };
  await ask();
  comments[0].createdAt = Date.now() - 25 * HOUR;
  act(() => { inboxItems.value = []; }); await settle(); // read again
  await ask();
  expect(posts).toEqual(["@{ben} How is this going?", "@{ben} How is this going?"]);
});

it("sends nothing to somebody who no longer has it, and Escape closes the box and not the inbox", async () => {
  await show(); await unfold();
  holder = "user:ana";
  act(() => must(button("Ask")).click()); await settle();
  expect(must(aside()).querySelector('[role="alert"]')?.textContent).toBe("Ben Osei does not have this task any more.");
  await press(must(must(aside()).querySelector("textarea")), "Enter");
  expect(posts).toEqual([]);
  await press(must(must(aside()).querySelector("textarea")), "Escape");
  expect([inboxOpen.value, !!button("Ask")]).toEqual([true, true]);
});

it("asks again for a look that nobody answered", async () => {
  const at = Date.now() - 50 * HOUR, was = must(vi.mocked(api.portal).getMockImplementation());
  vi.mocked(api.portal).mockImplementation((async (...a: Parameters<typeof was>) => (a[2] === "orgs/org_1/tasks/given"
    ? { tasks: [], looks: [{ id: "t_1", title: "Poster", workspaceId: "ws_1", projectId: null, due: null, assignee: null, holder: { id: "ben", name: "Ben Osei" }, given: { at, said: comments } }] }
    : was(...a))) as typeof api.portal);
  holder = ""; await show(); await unfold();
  expect(must(aside()).textContent).toContain("You asked Ben Osei for a look 2 days ago");
  act(() => must(button("Ask")).click()); await settle();
  expect(must(must(aside()).querySelector("textarea")).value).toBe("Could you take a look?");
  await press(must(must(aside()).querySelector("textarea")), "Enter");
  expect(posts).toEqual(["@{ben} Could you take a look?"]);
  expect([must(aside()).textContent?.includes("You wrote to Ben Osei just now"), button("Ask")]).toEqual([true, undefined]);
});

it("does not ask for a look that was given a moment ago", async () => {
  const at = Date.now() - 50 * HOUR, was = must(vi.mocked(api.portal).getMockImplementation());
  vi.mocked(api.portal).mockImplementation((async (...a: Parameters<typeof was>) => (a[2] === "orgs/org_1/tasks/given"
    ? { tasks: [], looks: [{ id: "t_1", title: "Poster", workspaceId: "ws_1", projectId: null, due: null, assignee: null, holder: { id: "ben", name: "Ben Osei" }, given: { at, said: [] } }] }
    : was(...a))) as typeof api.portal);
  await show(); await unfold();
  comments = [{ id: "c9", author: { id: "ben", name: "Ben Osei" }, body: "Looks good. @{u}", createdAt: Date.now() }];
  act(() => must(button("Ask")).click()); await settle();
  expect(must(aside()).querySelector('[role="alert"]')?.textContent).toBe("Ben Osei already answered this.");
  await press(must(must(aside()).querySelector("textarea")), "Enter");
  expect(posts).toEqual([]);
});

it("is not there when nobody has anything, or the Portal does not have the list", async () => {
  // Another organisation: what was read for the first one is not shown for it.
  const org = { id: "org_2", name: "Beta", role: "member", workspaces: [] };
  await show();
  expect(aside()).not.toBeNull();
  vi.mocked(api.portal).mockImplementation((async (_a: string, _m: string, path: string) => { if (path === "orgs/org_2/tasks/given") { reads++; throw new HostError(404, { code: "not_found", message: "No such path." }); } return {}; }) as typeof api.portal);
  const before = reads, tree = must(contexts.value);
  act(() => { contexts.value = { ...tree, accounts: [{ ...tree.accounts[0], orgs: [...tree.accounts[0].orgs, org] }], active: { account: "acct_1", org: "org_2", workspace: null } } as never; });
  await settle();
  expect([reads, inboxGiven.value.length, aside()]).toEqual([before + 1, 0, null]);
});

it("shows a question you asked with what was picked, and closes it there", async () => {
  let entries: Record<string, unknown> = { "pick:m1:ana": { value: { v: 1, conversation: "c1", place: 4, picks: [0] }, seq: 2, by: "ana", at: Date.now() } };
  const at = Date.now() - 2 * HOUR, sent: { ops: { op: string; id: string; value: unknown }[] }[] = [], was = must(vi.mocked(api.portal).getMockImplementation());
  vi.mocked(api.portal).mockImplementation((async (...a: Parameters<typeof was>) => {
    if (a[2] === "orgs/org_1/tasks/given") return { tasks: [] };
    if (a[2] !== "orgs/org_1/conversations/questions") return was(...a);
    return { names: { ben: "Ben Osei" }, questions: [{ message: { id: "m1", conversation: "c1", seq: 4, from: "user:u", subject: "question", body: "@{user:ben} Blue or green?\n1. Blue\n2. Green", mentions: ["user:ben"], hops: 0, at }, title: "comments:notes:n1", workspaceId: "ws_1", projectId: null, entries }] };
  }) as typeof api.portal);
  vi.spyOn(rooms, "readCoreRoom").mockImplementation(async () => parseCoreDoc({ entries }));
  vi.spyOn(rooms, "writeCoreRoom").mockImplementation((async (_s: unknown, _r: string, _k: string, ops: { op: string; id: string; value: unknown }[]) => { sent.push({ ops }); entries = { ...entries, [ops[0].id]: { value: ops[0].value, seq: 3, by: "u", at: Date.now() } }; return { applied: [{ i: 0, seq: 3 }], rejected: [] }; }) as never);
  await show(); await unfold();
  expect(must(aside()).textContent).toContain("Waiting on others · 1");
  expect(must(aside()).textContent).toContain("Blue: 1\u00a0· Ben Osei has not answered yet");
  act(() => must(button("Close")).click()); await settle();
  expect(sent.map((s) => s.ops)).toEqual([[{ op: "set", id: "ask:m1", value: { v: 1, conversation: "c1", place: 4, closed: 1 } }]]);
  expect([aside(), toasts.value.at(-1)?.text]).toEqual([null, "This question is closed. Blue has the most: 1 of 1 person."]);
});
