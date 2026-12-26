// @vitest-environment happy-dom
// Being asked for access: whoever looks after the place answers it in the inbox row with one press, and a reply waits for their "Send".
// Nothing is offered to somebody who cannot give it, for a message that asks for nothing, or once it was answered or given.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { HostError, api } from "../api/client";
import { placeAsked } from "../state/accessAsked";
import { answerAt, resetAnswersForTests } from "../state/inboxAnswer";
import { inboxItems, inboxOpen } from "../state/inbox";
import { toItems } from "../state/inboxLogic";
import { connection, contexts, toasts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

const ASK = "Hi, I can look at Design but not change it. Could you let me?", SUBJECT = "mini.access: ws_1";
type Said = { from?: string; subject?: string; body?: string };
let root: HTMLElement, posts: [string, string, unknown][], roles: Record<string, string>, refuse: boolean;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const offer = () => [...panel().querySelectorAll("button")].find((b) => b.textContent === "Let Vic change things");
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 4)); });
const note = (more: object = {}): OrgNotification => ({ id: "n1", sender: "Vic", kind: "message", why: "direct", conversationId: "cv_1", messageId: "ms_1", title: "", body: ASK, workspaceId: null, projectId: null, createdAt: Date.now(), readAt: null, ...more }) as OrgNotification;
const show = async (said: Said[], n = note()) => {
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body?: unknown) => {
    if (method !== "GET") {
      posts.push([method, path, body]);
      if (refuse && path.endsWith("/members")) throw new HostError(403, { code: "forbidden", message: "You cannot change that." } as never);
      if (path === "workspaces/ws_1/members") roles.vic = (body as { role: string }).role;
      return {};
    }
    if (path.includes("/messages")) return { messages: said.map((m, i) => ({ id: `ms_${i + 1}`, conversation: "cv_1", seq: i + 1, from: "user:vic", body: ASK, mentions: [], hops: 0, at: Date.now(), ...m })) };
    if (path === "workspaces/ws_1/members") return { members: Object.entries(roles).map(([userId, role]) => ({ userId, name: userId[0].toUpperCase() + userId.slice(1), role, status: "active" })) };
    if (path.includes("/members")) return { members: [] };
    return path.includes("/conversations/") ? { conversation: { id: "cv_1", kind: "dm", title: "", members: ["user:asha", "user:vic"], createdBy: "user:vic", createdAt: 1, head: 1 } } : { notifications: [n] };
  }) as unknown as typeof api.portal);
  inboxItems.value = toItems("a", "o", "Acme", [n]);
  act(() => render(h(InboxButton, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
};
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  posts = []; refuse = false; roles = { asha: "admin", vic: "viewer" };
  connection.value = "online"; toasts.value = [];
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({}));
  contexts.value = { local: [], active: { account: "a", org: "o", workspace: "a/ws_1" }, accounts: [{ id: "a", portalUrl: "", user: { id: "asha", email: "", name: "Asha" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [{ id: "a/ws_1", name: "Design", role: "admin", projects: [] }] }] }] } as never;
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); resetAnswersForTests(); contexts.value = null; inboxItems.value = []; toasts.value = []; vi.restoreAllMocks(); });
const grants = () => posts.filter(([, path]) => path.endsWith("/members"));

it("lets them change things with one press, and leaves the reply to be sent", async () => {
  await show([{ subject: SUBJECT }]);
  expect(panel().textContent).toContain("Vic can only look at Design now.");
  expect(grants()).toEqual([]);
  act(() => must(offer()).click());
  await settle();
  expect(grants()).toEqual([["POST", "workspaces/ws_1/members", { userId: "vic", role: "member", from: "viewer" }]]);
  expect(offer()).toBeUndefined();
  expect(toasts.value.at(-1)).toMatchObject({ text: "Vic can change things in Design now", undo: true });
  expect(must(panel().querySelector("textarea")).value).toBe("You can change things in Design now.");
  expect(posts.some(([, path]) => path.endsWith("/messages"))).toBe(false);
  // Taken back from the toast, it is offered again, and the reply that waited goes with it.
  act(() => toasts.value.at(-1)?.onAction?.());
  await settle();
  await settle();
  expect(roles.vic).toBe("viewer");
  expect(panel().querySelector("textarea")).toBeNull();
  expect(offer()).toBeDefined();
});

it("says why when the Portal refuses, and writes no reply", async () => {
  refuse = true;
  await show([{ subject: SUBJECT }]);
  act(() => must(offer()).click());
  await settle();
  expect(toasts.value.at(-1)?.undo).toBeFalsy();
  expect(offer()).toBeDefined();
  expect(answerAt(inboxItems.value[0].key).open).toBe(false);
});

it("offers nothing that is not asked, not open any more, or not this person's to give", async () => {
  const none = async (said: Said[], n?: OrgNotification) => { await show(said, n); expect(offer()).toBeUndefined(); act(() => { inboxOpen.value = false; render(null, root); }); };
  await none([{}]);
  await none([{ subject: SUBJECT }, { from: "user:asha", body: "Later." }]);
  await none([{ subject: "mini.access: ws_9" }]);
  await none([{ subject: SUBJECT }], note({ why: undefined }));
  // Written by somebody else than the viewer: it is about whoever wrote it.
  await none([{ subject: SUBJECT, from: "user:eve" }]);
  await none([{ subject: SUBJECT, from: "bot:vic/helper" }]);
  roles = { asha: "admin", vic: "member" };
  await none([{ subject: SUBJECT }]);
  roles = { asha: "member", vic: "viewer" };
  await none([{ subject: SUBJECT }]);
  expect(posts).toEqual([]);
});

it("reads the place from the subject, and nothing else", () => {
  expect(placeAsked("mini.access: ws_1/prj_2")).toEqual({ workspaceId: "ws_1", projectId: "prj_2" });
  for (const s of [undefined, "", "mini.access: ", "access: ws_1", "mini.access: a/b/c", "mini.access: ../x", "mini.access: ws_1?x"]) expect(placeAsked(s)).toBeNull();
});
