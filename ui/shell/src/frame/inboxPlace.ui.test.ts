// @vitest-environment happy-dom
// A message about a place in an item (a comment in a note, a request to read it): the row says what is asked and opens the item, and
// the conversation it came in stays one press away.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import { api } from "../api/client";
import { inboxItems, inboxOpen } from "../state/inbox";
import { toItems } from "../state/inboxLogic";
import { apps, contexts } from "../state/store";
import { must } from "../testSupport";
import { InboxButton } from "./Inbox";

const opened = vi.hoisted(() => ({ shared: vi.fn((): string | null => "v1"), view: vi.fn(() => "v1") }));
vi.mock("../state/sharedItems", async (orig) => ({ ...(await orig<typeof import("../state/sharedItems")>()), openShared: opened.shared }));
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView: opened.view }));

const NOTES = "dev.mini.notes", link = (workspace: string) => must(itemLink({ app: NOTES, key: "n_1#read", workspace }));
const note = (title: string, body: string): OrgNotification => ({ id: "m1", sender: "Ana", kind: "message", conversationId: "cv_1", messageId: "ms_1", title, body, workspaceId: "ws_1", projectId: null, createdAt: Date.now(), readAt: null });
const PLEASE = "Please read “Launch plan” by Friday: @{user:u}", READ = "a request to read the note “Launch plan”";
const at = { account: "a", org: "o", workspace: "a/ws_1" };

let root: HTMLElement;
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const button = (words: string) => must([...panel().querySelectorAll("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words));
const press = (words: string) => act(() => button(words).click());
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 4)); });
const show = async (n: OrgNotification, ...older: OrgNotification[]) => {
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string) => (method === "GET" ? { notifications: [n, ...older] } : {})) as unknown as typeof api.portal);
  inboxItems.value = toItems("a", "o", "Acme", [n, ...older]);
  act(() => render(h(InboxButton, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
};

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({}));
  apps.value = [{ id: NOTES, enabled: true, manifest: { id: NOTES, name: "Notes", capabilities: [], views: [{ id: "main", title: "Notes", slots: ["pane"] }] } }] as never;
  contexts.value = { local: [], active: at, accounts: [{ id: "a", portalUrl: "", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "o", name: "Acme", role: "member", workspaces: [{ id: "a/ws_1", name: "Design", role: "member", projects: [] }] }] }] } as never;
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; apps.value = []; inboxItems.value = []; vi.restoreAllMocks(); opened.shared.mockClear(); opened.view.mockClear(); });

it("says what a teammate asks to be read, puts it with what waits on the reader, and opens the note", async () => {
  await show(note(READ, `${PLEASE}\n${link("ws_1")}`));
  const words = panel().textContent ?? "";
  expect(words).toContain("Ana asks you to read");
  expect(words).toContain("Waiting on you");
  expect(words).toContain("Please read “Launch plan” by Friday");
  expect(words).not.toMatch(/Friday:|@you|an item in|Got it/);
  press("Open in Notes");
  expect(opened.shared).toHaveBeenCalledWith(NOTES, "n_1#read", undefined, expect.objectContaining({ workspace: "a/ws_1" }));
  expect(opened.view).not.toHaveBeenCalled();
});

it("keeps the conversation under More", async () => {
  await show(note("comments on the note “Launch plan”", `On “the red balloon”: @{user:u} it is paid.\n${link("ws_1")}`));
  expect(panel().textContent).toContain("Ana mentioned you in");
  press("Snooze or mute comments on the note “Launch plan”");
  press("The conversation");
  expect(opened.shared).not.toHaveBeenCalled();
  expect(opened.view).toHaveBeenCalledWith(expect.objectContaining({ appId: "dev.mini.portal", params: { section: "messages", conversation: "cv_1", message: "ms_1" } }));
});

it("marks read only what was opened, and nothing when it did not open", async () => {
  const other = must(itemLink({ app: NOTES, key: "n_2", workspace: "ws_1" })), at = Date.now();
  const older: OrgNotification[] = [{ ...note("general", `@{user:u} and this one\n${other}`), id: "m2", messageId: "ms_2", createdAt: at - 1000 }, { ...note("general", `@{user:u} see\n${link("ws_1")}`), id: "m3", messageId: "ms_3", createdAt: at - 2000 }];
  const unread = () => inboxItems.value.filter((i) => i.note.readAt === null).map((i) => i.note.id);
  await show({ ...note("general", `@{user:u} look\n${link("ws_1")}`), id: "n0" }, ...older);
  press("Open in Notes");
  expect(unread()).toEqual(["m2"]);
  act(() => { inboxOpen.value = false; });
  // Notes is here, but nothing opens: the conversation does, and with it all of it is seen.
  opened.shared.mockReturnValueOnce(null);
  await show({ ...note("general", `@{user:u} look\n${link("ws_1")}`), id: "n1" }, { ...older[0], id: "n2" });
  press("Open in Notes");
  expect(opened.view).toHaveBeenCalledWith(expect.objectContaining({ params: { section: "messages", conversation: "cv_1", message: "ms_1" } }));
  expect(unread()).toEqual([]);
});

it("opens the conversation where the link stands in a sentence, is for another team, or the app is not here", async () => {
  await show(note("general", `@{user:u} see ${link("ws_1")} first`));
  press("Open in Portal");
  act(() => { inboxOpen.value = false; });
  await show(note("general", `@{user:u} look\n${link("ws_9")}`));
  press("Open in Notes");
  act(() => { inboxOpen.value = false; });
  apps.value = [];
  await show(note(READ, `${PLEASE}\n${link("ws_1")}`));
  press("Open in Portal");
  expect(opened.shared).not.toHaveBeenCalled();
  expect(opened.view).toHaveBeenCalledTimes(3);
});
