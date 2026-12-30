// @vitest-environment happy-dom
// "Add to…" on a message, as a person meets it: a task on the board they pick, an event or a note of their own, each leading back.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Address } from "@mini/types";
import type { Session } from "./session";

const me = "user:amy" as Address;
const world = vi.hoisted(() => ({
  tasks: [] as unknown[][], sent: [] as unknown[], invoked: [] as unknown[][], opened: [] as unknown[], conv: {} as Record<string, unknown>,
  refuse: null as { code: string; message: string } | null, answer: { status: "ok", output: { created: true } } as unknown, offline: false,
}));

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async () => ({ head: 0, entries: {} }), shelvedItems: async () => ({ head: 0, entries: {} }),
  createTask: async (...a: unknown[]) => { if (world.refuse) throw world.refuse; world.tasks.push(a); return { id: "t9", title: "x" }; },
  task: async (id: string) => ({ id, title: "Call the print shop", columnName: "To do", workspaceId: "ws1", projectId: "p1" }),
}));
vi.mock("./host", async (orig) => {
  const { overInvoke } = await import("./waits.testkit");
  const messages: Record<string, unknown> = {
    conversations: async () => [{ ...world.conv }],
    get: async () => ({ ...world.conv, names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({
      id, close() {}, subscribe: () => () => {}, markRead: async () => {},
      send: async (m: { body: string }) => { if (world.offline) throw new Error("offline"); world.sent.push(m); return { id: "m3", conversation: id, seq: 3, from: "user:amy", body: m.body, mentions: [], hops: 0, at: 3 }; },
      history: async () => [
        { id: "m1", conversation: id, seq: 1, from: "user:bea", body: "Call the print shop", mentions: [], hops: 0, at: 1 },
        { id: "m2", conversation: id, seq: 2, from: "user:bea", body: "And the florist", mentions: [], hops: 0, at: 2 },
      ],
    }),
    mail: { inbox: async () => [] },
    at: () => messages,
  };
  return {
    ...(await orig<typeof import("./host")>()),
    appsAt: async () => [],
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: () => () => {}, shared: { openItem: () => true },
      ui: { openView: (o: unknown) => { world.opened.push(o); } }, invokeOrWait: overInvoke(async (...a: unknown[]) => { world.invoked.push(a); return world.answer; }) },
  };
});

import { answer, waiting } from "./waits.testkit";

const root = document.createElement("div");
// Loading Messages takes seconds when every suite runs at once: it does not count against the first test.
beforeAll(async () => { await Promise.all([import("./session"), import("./sections/Messages")]); }, 60_000);
beforeEach(() => {
  Object.assign(world, { tasks: [], sent: [], invoked: [], opened: [], refuse: null, offline: false, answer: { status: "ok", output: { created: true } } });
  world.conv = { id: "c1", org: "org1", kind: "channel", title: "launch", scope: { kind: "project", id: "p1", workspaceId: "ws1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: 2, lastAt: 2, mine: [{ address: me, readSeq: 2, unread: 0 }], unread: 0 };
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(at = { workspace: "member", project: "member" }) {
  const { SessionProvider } = await import("./session"), { ToastHost } = await import("./kitx");
  const { Messages } = await import("./sections/Messages");
  const s = {
    account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false,
    org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [{ id: "acct/ws1", name: "Studio", role: at.workspace, projects: [{ id: "acct/p1", name: "Launch", role: at.project }] }] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params: { conversation: "c1" } }, go: vi.fn(),
  } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {}), h(ToastHost, {})), root); });
  await settle();
}
const adds = () => [...root.querySelectorAll<HTMLButtonElement>('[data-add="add"]')];
const form = () => document.querySelector<HTMLFormElement>("form.brief-keep");
const inForm = (words: string) => [...(form()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent?.trim() === words);
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const pick = async (label: string, value: string) => {
  const l = [...(form()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label), el = document.getElementById(l?.getAttribute("for") ?? "") as HTMLSelectElement;
  await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
};
const LINK = (ws = "&prj=p1") => `mini://open?app=dev.mini.portal&view=main&item=message%3Ac1%2Fm1&ws=ws1${ws}`;

it("makes a task on the conversation's board that leads back, says nothing of who wrote it, and shows it here only when asked", async () => {
  await mount();
  await press(adds()[0]);
  expect(form()?.querySelector("textarea")?.value).toBe("Call the print shop");
  expect(form()?.textContent).toContain("Everyone on Studio › Launch can see it.");
  expect(world.tasks).toHaveLength(0);
  await pick("For", "user:bea");
  await press(inForm("Add task"));
  expect(world.tasks).toEqual([[{ workspace: "ws1", project: "p1" }, { title: "Call the print shop", notes: `From a message: ${LINK()}`, assignee: "user:bea" }]]);
  expect(world.sent).toEqual([]);
  expect(form()).toBeNull();

  await press(adds()[0]);
  await pick("On", "workspace:ws1");
  await act(async () => { form()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
  await press(inForm("Add task"));
  expect(world.tasks[1]).toEqual([{ workspace: "ws1" }, { title: "Call the print shop", notes: `From a message: ${LINK("")}` }]);
  expect(world.sent).toEqual([{ body: "mini://open?app=dev.mini.teamboard&item=task%3At9&ws=ws1" }]);
});

it("offers only the boards the person may write on; one who may only look still keeps an event or a note, with the way back", async () => {
  await mount({ workspace: "viewer", project: "viewer" });
  await press(adds()[0]);
  expect(inForm("Board")).toBeUndefined();
  await press(inForm("Notes"));
  await press(inForm("Add note"));
  expect(world.invoked).toEqual([["notes.create.v1", expect.objectContaining({ text: `Call the print shop\n\nBea Lund wrote this in Messages. ${LINK()}` })]]);
  expect(world.tasks).toHaveLength(0);
});

it("closes on a task that was made though the message showing it did not go, so it is not made twice", async () => {
  await mount();
  world.offline = true;
  await press(adds()[0]);
  await act(async () => { form()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
  await press(inForm("Add task"));
  expect(world.tasks).toHaveLength(1);
  expect(form()).toBeNull();
  expect(document.body.textContent).toContain("It could not be shown here.");
});

it("keeps what was written when the board refuses, and says why", async () => {
  world.refuse = { code: "forbidden", message: "You can view this board but not add tasks to it." };
  await mount();
  await press(adds()[0]);
  await press(inForm("Add task"));
  expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("not add tasks to it");
  expect(form()?.querySelector("textarea")?.value).toBe("Call the print shop");
});

it("makes an event or a note of the person's own", async () => {
  await mount();
  await press(adds()[0]);
  await press(inForm("Schedule"));
  expect(form()?.textContent).toContain("Only you see it.");
  await press(inForm("Add event"));
  expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("Pick a day.");
  await press(inForm("Notes"));
  await press(inForm("Add note"));
  expect(world.invoked).toEqual([["notes.create.v1", { text: `Call the print shop\n\nBea Lund wrote this in Messages. ${LINK()}`, kind: "note", app: "dev.mini.portal" }]]);
  expect(world.tasks).toHaveLength(0);
});

it("stays and says that it waits when Mini asks first; the note is made once after Allow, and a no is said", async () => {
  world.answer = { status: "pending", request: "r" };
  await mount();
  await press(adds()[0]); await press(inForm("Notes")); await press(inForm("Add note"));
  expect(form()?.textContent).toContain("It waits for your approval in Mini.");
  await act(async () => answer("denied")); await settle();
  expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("The note was not added. You did not allow it.");
  await press(inForm("Add note"));
  world.answer = { status: "ok", output: { id: "n1" } };
  await act(async () => answer("allowed")); await settle();
  expect(form()).toBeNull();
  expect(document.body.textContent).toContain("Added to your Notes.");
  expect(world.invoked).toHaveLength(3);
});

it("Cancel ends the wait, so an Allow after it adds nothing", async () => {
  world.answer = { status: "pending", request: "r" };
  await mount();
  await press(adds()[0]); await press(inForm("Notes")); await press(inForm("Add note"));
  await press(inForm("Cancel"));
  expect([form(), waiting(), world.invoked.length]).toEqual([null, 0, 1]);
});

it("copies the link to the message, for its own place and not the board picked, and says who it opens for", async () => {
  const copied: string[] = [];
  let refuse = false;
  const write = vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => { if (refuse) throw new Error("no"); copied.push(t); });
  await mount();
  await press(adds()[0]);
  await pick("On", "workspace:ws1");
  await press(inForm("Copy link"));
  expect(copied).toEqual([LINK()]);
  expect(form()).toBeNull();
  expect(document.body.textContent).toContain("Link copied. It opens only for people in this conversation.");
  expect([world.tasks, world.sent, world.invoked]).toEqual([[], [], []]);

  refuse = true;
  await press(adds()[0]);
  await press(inForm("Copy link"));
  expect(form()?.querySelector('[role="alert"]')?.textContent).toContain("The link was not copied. Try again.");
  write.mockRestore();
});

it("does not offer to show a task where someone reads on another portal, and lets a reader who is no member add their own", async () => {
  world.conv = { ...world.conv, kind: "dm", members: ["user:amy", "user:cy@other.example"] };
  await mount();
  await press(adds()[0]);
  expect(form()?.querySelector('input[type="checkbox"]')).toBeNull();
  expect(form()?.textContent).not.toContain("other.example");
});

it("is one stop for Tab, at the newest message; the arrow keys go between messages", async () => {
  await mount();
  expect(adds().map((b) => b.tabIndex)).toEqual([-1, 0]);
  expect(adds()[0]?.getAttribute("aria-label")).toBe("Add to an app: the message from Bea Lund");
  adds()[1]?.focus();
  const key = (k: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  await key("ArrowUp");
  expect(document.activeElement).toBe(adds()[0]);
  await key("ArrowUp");
  expect(document.activeElement).toBe(adds()[0]);
  await key("ArrowDown");
  expect(document.activeElement).toBe(adds()[1]);
});
