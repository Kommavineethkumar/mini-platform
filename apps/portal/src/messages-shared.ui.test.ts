// @vitest-environment happy-dom
// A task or project put in a message, as the people in the conversation meet it: picked by name, sent as an id alone, drawn from
// what each reader's own Portal answers, changing while the message is open, and saying nothing to someone without access.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "@mini/types";
import { PortalError } from "./host";
import type { Session } from "./session";
import type { OrgTask } from "./types";

const me = "user:amy" as Address;
const TASK = "mini://open?app=dev.mini.teamboard&item=task%3At1", PROJECT = "mini://open?app=dev.mini.portal&item=project%3Ap1";
// biome-ignore lint/suspicious/noExplicitAny: test doubles of the Portal's answers, read field by field
type Json = any;
const w = vi.hoisted(() => ({ convs: [] as Json[], messages: {} as Record<string, Json[]>, sent: [] as Json[], tasks: new Map<string, Json>(), refuse: null as unknown, list: [] as Json[], listFails: null as unknown, summary: null as Json, opened: [] as Json[], asked: [] as string[], gate: null as Promise<void> | null }));

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  orgFederation: async () => null,
  task: async (id: string) => { w.asked.push(id); await w.gate; if (w.refuse) throw w.refuse; const t = w.tasks.get(id); if (!t) throw new PortalError("not_found", "No such task.", 404); return { ...t }; },
  orgTasks: async () => { if (w.listFails) throw w.listFails; return w.list; },
  projectSummary: async () => { if (w.refuse) throw w.refuse; return w.summary; },
}));
vi.mock("./host", async (orig) => {
  const messages: Record<string, unknown> = {
    conversations: async () => w.convs.map((c) => ({ ...c })),
    get: async (id: string) => ({ ...w.convs.find((c) => c.id === id), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    open: (id: string) => ({
      id, close() {}, subscribe: () => () => {}, markRead: async () => {}, history: async () => w.messages[id] ?? [],
      send: async (m: Json) => { w.sent.push(m); return { id: "sent", conversation: id, seq: 9, from: "user:amy", mentions: [], hops: 0, at: Date.now(), ...m }; },
    }),
    mail: { inbox: async () => w.convs.filter((c) => c.kind === "mail") }, at: () => messages, pending: async () => [], flush: async () => {},
  };
  return { ...(await orig<typeof import("./host")>()), mini: {
    messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: () => () => {}, settings: {},
    ui: { openView: (o: unknown) => { w.opened.push(o); } },
  } };
});

const conv = (id: string, o: object = {}) => ({ id, org: "org1", kind: "dm", scope: { kind: "org", id: "org1" }, members: [me, "user:bea"], createdBy: "bea", createdAt: 1, head: 1, lastAt: 1000, mine: [{ address: me, readSeq: 1, unread: 0 }], unread: 0, ...o });
const msg = (id: string, body: string, o: object = {}) => ({ id: `${id}-m1`, conversation: id, seq: 1, from: "user:bea", body, mentions: [], hops: 0, at: 1, ...o });
const task = (id: string, title: string, o: object = {}): OrgTask => ({ id, title, workspaceId: "ws1", projectId: "p1", column: "doing", columnName: "Doing", done: false, due: null, labels: [], assignee: null, assigneeLabel: null, updatedAt: 1, scope: { workspace: { id: "ws1", name: "Studio" }, project: { id: "p1", name: "Launch" } }, ...o });
const rollup = (o: object = {}) => ({ project: { id: "p1", name: "Launch", slug: "launch" }, lead: null, memberCount: 2, tasks: { total: 4, open: 3, done: 1, overdue: 1, blocked: 0, byColumn: [] }, milestones: { open: 0, closed: 0, nextDue: null }, latestUpdate: null, ...o });

const root = document.createElement("div");
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") || b.textContent || "").trim() === name);
const box = () => root.querySelector('textarea[aria-label="Message"]') as HTMLTextAreaElement;
const cards = () => [...root.querySelectorAll<HTMLElement>(".msg-card")];
const picks = () => [...document.querySelectorAll<HTMLButtonElement>("button[data-item]")].map((b) => b.querySelector(".msg-pick-title")?.textContent);
const search = () => document.querySelector('.mini-dialog input[type="search"]') as HTMLInputElement;
const go = vi.fn();

beforeAll(async () => { await import("./sections/Messages"); }, 60_000);
beforeEach(() => {
  w.convs = [conv("d1")]; w.messages = { d1: [msg("d1", `Can you look?\n${TASK}`)] }; w.sent = []; w.refuse = null; w.listFails = null; w.opened = []; w.asked = []; w.gate = null;
  w.tasks = new Map([["t1", task("t1", "Fix the login page", { assignee: me, due: "2020-01-02" })]]);
  w.list = [task("t1", "Fix the login page"), task("t2", "Write the notes", { assignee: me }), task("t3", "Old thing", { done: true })];
  w.summary = rollup(); go.mockClear();
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

async function mount(id: string | null = "d1") {
  const { SessionProvider } = await import("./session");
  const { Messages } = await import("./sections/Messages");
  const session = {
    account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false,
    org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [{ id: "acct/ws1", name: "Studio", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "member" }, { id: "acct/p2", name: "Site", role: "member" }] }] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }], nav: { section: "messages", params: {} }, go,
  } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session }, h(Messages, {})), root); });
  await settle();
  if (id) await click(root.querySelector(`[data-conversation="${id}"]`));
}
const changed = async () => { await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { topics: ["tasks"] } })); }); await settle(); };

describe("reading one", () => {
  it("shows the task under the words as it stands now, and opens it on the board", async () => {
    await mount();
    expect(root.querySelector(".msg-body")?.textContent).toBe("Can you look?");
    expect(root.textContent).not.toContain("mini://");
    const [card] = cards();
    expect(card?.textContent).toContain("Fix the login page");
    expect(card?.getAttribute("aria-label")).toMatch(/^Fix the login page\. Doing\. \d+ days overdue\. Yours\. Launch\. Open on the board$/);
    await click(card);
    expect(w.opened).toEqual([expect.objectContaining({ app: "dev.mini.teamboard", params: expect.objectContaining({ workspace: "ws1", project: "p1", task: "t1" }) })]);
  });

  it("follows the task while the message is open", async () => {
    await mount();
    w.tasks.set("t1", task("t1", "Fix the login page", { assignee: me, due: "2020-01-02", done: true, columnName: "Shipped" }));
    await changed();
    expect(cards()[0]?.getAttribute("aria-label")).toBe("Fix the login page. Done. Yours. Launch. Open on the board");
    w.tasks.set("t1", task("t1", "Fix the login page", { blocked: true, assignee: "bot:bea/scout", assigneeLabel: "Scout" }));
    await changed();
    expect(cards()[0]?.getAttribute("aria-label")).toBe("Fix the login page. Blocked. Scout (bot). Launch. Open on the board");
  });

  it("says the same to someone without access and when it is gone, and keeps no name it had", async () => {
    await mount();
    w.refuse = new PortalError("forbidden", "You need access to Launch to read Fix the login page.", 403);
    await changed();
    const refused = cards()[0]?.textContent;
    expect(refused).toBe("You can’t open this task. It is somewhere you don’t have access to, or it was deleted.");
    expect(root.textContent).not.toMatch(/login page|Launch/);
    expect(cards()[0]?.closest("button")).toBeNull();
    // asking again shows nothing of it while the answer is out
    let answer = () => {};
    w.gate = new Promise<void>((r) => { answer = r; });
    await changed();
    expect(cards()[0]?.textContent).toBe(refused);
    w.refuse = null; w.tasks.clear();
    answer(); await settle();
    expect(cards()[0]?.textContent).toBe(refused);
  });

  it("offers another try when the portal cannot be reached, and keeps what it last knew", async () => {
    w.refuse = new PortalError("offline", "Your portal can’t be reached.", 0);
    await mount();
    expect(cards()[0]?.textContent).toContain("could not be loaded");
    w.refuse = null;
    await click(button("Try again"));
    expect(cards()[0]?.textContent).toContain("Fix the login page");
    w.refuse = new PortalError("offline", "Your portal can’t be reached.", 0);
    await changed();
    expect(cards()[0]?.textContent).toContain("Fix the login page");
  });

  it("shows a project in counts, and a message of items alone has no empty bubble", async () => {
    w.messages.d1 = [msg("d1", PROJECT)];
    await mount();
    expect(root.querySelector(".msg-body")).toBeNull();
    expect(cards()[0]?.getAttribute("aria-label")).toBe("Launch. 1 of 4 done. 1 overdue. 3 open. Open the project");
    await click(cards()[0]);
    expect(go).toHaveBeenCalledWith("projects", { project: "p1" });
    expect(root.querySelector(".msg-row-line")?.textContent).toBe("Bea Lund: Shared a project");
  });
});

describe("adding one", () => {
  it("finds a task by name, shows it in the draft and sends only its id", async () => {
    await mount();
    await type(box(), "Here it is");
    await click(button("Add a task or project"));
    expect(picks()).toEqual(["Write the notes", "Fix the login page", "Launch", "Site"]);
    await type(search(), "login");
    expect(picks()).toEqual(["Fix the login page"]);
    await key(search(), "Enter");
    expect(document.querySelector(".mini-dialog")).toBeNull();
    expect(w.sent).toEqual([]);
    expect(root.querySelector(".msg-draft-items")?.textContent).toBe("Fix the login page");
    await click(button("Send"));
    expect(w.sent).toEqual([{ body: `Here it is\n${TASK}&ws=ws1&prj=p1` }]);
    expect(root.querySelector(".msg-draft-items")).toBeNull();
  });

  it("sends an item with no words, takes one out again, and offers none twice", async () => {
    await mount();
    expect((button("Send") as HTMLButtonElement).disabled).toBe(true);
    await click(button("Add a task or project"));
    await click([...document.querySelectorAll("button[data-item]")].find((b) => b.textContent?.includes("Launch") && !b.textContent.includes("Doing")));
    await click(button("Add a task or project"));
    expect(picks()).not.toContain("Launch");
    await click([...document.querySelectorAll("button[data-item]")][0]);
    await click(button("Take out Write the notes"));
    await click(button("Send"));
    expect(w.sent).toEqual([{ body: `${PROJECT}&ws=ws1` }]);
  });

  it("moves through the list with the arrows, and Escape closes it", async () => {
    await mount();
    await click(button("Add a task or project"));
    await key(search(), "ArrowDown");
    expect(document.activeElement?.textContent).toContain("Write the notes");
    await key(document.activeElement as Element, "ArrowDown");
    expect(document.activeElement?.textContent).toContain("Fix the login page");
    await key(document.activeElement as Element, "ArrowUp"); await key(document.activeElement as Element, "ArrowUp");
    expect(document.activeElement).toBe(search());
    await key(search(), "Escape");
    expect(document.querySelector(".mini-dialog")).toBeNull();
  });

  it("still offers projects when the tasks cannot be read, and says when nothing matches", async () => {
    w.listFails = new PortalError("offline", "Your portal can’t be reached.", 0);
    await mount();
    await click(button("Add a task or project"));
    expect(picks()).toEqual(["Launch", "Site"]);
    w.listFails = null;
    await click(button("Try again"));
    await type(search(), "zebra");
    expect(document.querySelector(".msg-picker")?.textContent).toContain("Nothing you can open matches this.");
  });

  it("is not offered where someone reads on another portal", async () => {
    w.convs = [conv("d1", { members: [me, "user:zed@other.example"] })];
    await mount();
    expect(button("Send")).toBeTruthy();
    expect(button("Add a task or project")).toBeUndefined();
  });
});
