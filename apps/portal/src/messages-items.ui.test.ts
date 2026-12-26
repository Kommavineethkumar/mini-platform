// @vitest-environment happy-dom
// Discussions of items in Portal's Messages, as a person meets them: called by the item's name, apart from the channels people
// started, found by that name, and leading back to the item in its app.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { Session } from "./session";

const me = "user:amy" as Address;
const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes";
const world = vi.hoisted(() => ({
  convs: [] as { id: string }[], names: {} as Record<string, unknown>, apps: [] as unknown, opened: [] as unknown[], created: [] as unknown[], reads: [] as unknown[],
  narrow: false, body: "", linked: {} as Record<string, { from: string; body: string }>, asked: [] as unknown[][], hear: [] as ((e: unknown) => void)[], shelf: {} as Record<string, unknown>, shelfReads: 0,
}));

vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => [{ userId: "amy", name: "Amy" }, { userId: "bea", name: "Bea Lund" }],
  orgFederation: async () => ({ portal: { enabled: false }, policy: { enabled: false, allow: [] } }),
  discussedItems: async (...a: unknown[]) => { world.reads.push(a); return { head: 1, entries: world.names }; },
  messageById: async (...a: unknown[]) => {
    world.asked.push(a);
    const m = world.linked[String(a[3])];
    if (!m) throw { code: "not_found", status: 404, message: "Not found." };
    return { id: a[3], conversation: a[2], seq: 4, mentions: [], hops: 0, at: 4, ...m };
  },
  shelvedItems: async () => { world.shelfReads++; return { head: 1, entries: world.shelf }; },
}));
vi.mock("./host", async (orig) => {
  const messages: Record<string, unknown> = {
    conversations: async () => world.convs.map((c) => ({ ...c })),
    get: async (id: string) => ({ ...world.convs.find((c) => c.id === id), names: { "user:amy": "Amy", "user:bea": "Bea Lund" } }),
    create: async (o: unknown) => { world.created.push(o); throw new Error("not in this test"); },
    open: (id: string) => ({
      id, close() {}, subscribe: () => () => {}, markRead: async () => {},
      history: async () => [{ id: `${id}-m1`, conversation: id, seq: 1, from: "user:bea", body: world.body, mentions: [], hops: 0, at: 1 }],
    }),
    mail: { inbox: async () => [] },
    at: () => messages,
  };
  return {
    ...(await orig<typeof import("./host")>()),
    appsAt: async () => { if (world.apps instanceof Error) throw world.apps; return world.apps; },
    mini: { messages, context: { account: "acct", org: "org1", workspace: "acct/ws1" }, on: (n: string, f: (e: unknown) => void) => { if (n === "portal.event") world.hear.push(f); return () => { world.hear = world.hear.filter((x) => x !== f); }; }, shared: { openItem: (o: unknown) => { world.opened.push(o); return true; } } },
  };
});

const conv = (id: string, title: string, o: object = {}) => ({
  id, org: "org1", kind: "channel", title, scope: { kind: "workspace", id: "ws1" }, members: ["user:amy", "user:bea"], createdBy: "bea", createdAt: 1, head: 1, lastAt: 1000,
  mine: [{ address: me, readSeq: 1, unread: 0 }], unread: 0, ...o,
});
const discussion = (id: string, app: string, key: string, o: object = {}) => conv(id, `comments:${app}:${key}`, { open: true, ...o });
const unread = (n: number) => ({ mine: [{ address: me, readSeq: 0, unread: n }], unread: n });
const entry = (app: string, key: string, title: string) => ({ [discussionEntryId(app, key)]: { value: { v: 1, app, key, title }, seq: 1 } });

const root = document.createElement("div");
beforeEach(async () => {
  (await import("./fold")).forgetFolds();
  world.opened = []; world.created = []; world.reads = [];
  world.body = "What about the date?"; world.shelf = {}; world.shelfReads = 0; world.linked = {}; world.asked = []; world.hear = [];
  world.apps = [{ id: CANVAS, name: "Canvas", enabled: true }, { id: NOTES, name: "Notes", enabled: true }];
  world.names = { ...entry(CANVAS, "launch", "Launch plan"), ...entry(NOTES, "n1", "Meeting notes") };
  world.convs = [
    discussion("d1", CANVAS, "launch", { lastAt: 9000, ...unread(2) }), discussion("d2", NOTES, "n1", { lastAt: 8000, ...unread(1) }),
    conv("c1", "general", { lastAt: 500 }), conv("c2", "design", { lastAt: 400 }),
  ];
  document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(params: Record<string, string> = {}) {
  const { SessionProvider } = await import("./session");
  const { Messages } = await import("./sections/Messages");
  const s = {
    account: "acct", role: "member", isAdmin: false, seesAdmin: false, isOperator: false,
    org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [{ id: "acct/ws1", name: "Studio", role: "member", projects: [{ id: "acct/p1", name: "Launch", role: "member" }] }] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, people: [], nav: { section: "messages", params }, go: vi.fn(),
  } as unknown as Session;
  await act(async () => { render(h(SessionProvider, { session: s }, h(Messages, {})), root); });
  await settle();
}
const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".msg-row")];
const names = () => rows().map((r) => r.querySelector(".msg-row-title")?.textContent);
const group = () => root.querySelector<HTMLButtonElement>("button.msg-group-head");
const button = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.getAttribute("aria-label") || b.textContent || ""));
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => b.click()); await settle(); };
const type = async (el: HTMLInputElement | null, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const search = () => root.querySelector<HTMLInputElement>('input[type="search"]');

describe("the list", () => {
  it("keeps them apart and folded under the channels people started, with what is unread in them", async () => {
    await mount();
    expect(names()).toEqual(["# general", "# design"]);
    expect(group()?.getAttribute("aria-expanded")).toBe("false");
    expect(group()?.getAttribute("aria-label")).toBe("About items, 2 discussions, 3 unread");
    expect(group()?.querySelector(".mini-badge")?.textContent).toBe("3");
    await press(group());
    expect(group()?.getAttribute("aria-expanded")).toBe("true");
    expect(names()).toEqual(["# general", "# design", "Launch plan", "Meeting notes"]);
    expect(rows()[2]?.getAttribute("aria-label")).toBe("Discussion: Launch plan in Canvas, 2 unread. Bea Lund: What about the date?");
    expect(rows()[2]?.querySelector(".msg-row-app")?.textContent).toBe("Canvas");
    await press(group());
    expect(rows()).toHaveLength(2);
  });

  it("finds one by the item's name, folded or not, and never by the id in its title", async () => {
    await mount();
    await type(search(), "launch");
    expect(names()).toEqual(["Launch plan"]);
    expect(group()).toBeNull();
    await type(search(), "comments:");
    expect(rows()).toHaveLength(0);
    expect(root.innerHTML).not.toContain("dev.mini");
  });

  it("walks from the last channel into them with the arrow keys, past the line between", async () => {
    await mount();
    await press(group());
    const owned = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      const all = rows();
      all[1]?.focus();
      await act(async () => { all[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(all[2]);
      await act(async () => { all[2]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(all[1]);
      expect(all.filter((r) => r.tabIndex === 0)).toEqual([all[1]]);
    } finally { owned.mockRestore(); }
  });

  it("is shown when there is nothing else, and when a link opens one", async () => {
    world.convs = world.convs.slice(0, 2);
    await mount();
    expect(names()).toEqual(["Launch plan", "Meeting notes"]);
    act(() => render(null, root));
    world.convs = [...world.convs, conv("c1", "general")];
    await mount({ conversation: "d2" });
    expect(names()).toContain("Meeting notes");
    expect(root.querySelector('.msg-row[aria-current="true"]')?.getAttribute("data-conversation")).toBe("d2");
  });

  it("has no such line without any, and does not take a private channel for one", async () => {
    world.convs = [conv("c1", "general"), conv("fake", "comments:dev.mini.canvas:launch")];
    await mount();
    expect(root.querySelector(".msg-group")).toBeNull();
    expect(names()).toEqual(["# general", "# Untitled channel"]);
    await press(rows()[1]);
    expect(button(/^Open Launch plan/)).toBeUndefined();
  });

  it("reads the names of a workspace once, however many discussions it has", async () => {
    await mount();
    expect(world.reads).toEqual([["acct", "org1", { kind: "workspace", id: "ws1" }]]);
  });
});

describe("an open one", () => {
  it("is headed by the item and opens it in its app, in its own project, with the key alone", async () => {
    world.convs = [discussion("d1", CANVAS, "launch", { scope: { kind: "project", id: "p1", workspaceId: "ws1" } }), conv("c1", "general")];
    await mount({ conversation: "d1" });
    expect(root.querySelector(".msg-thread h2")?.textContent).toBe("Launch plan");
    expect(root.querySelector(".msg-thread-title .muted")?.textContent).toBe("Discussion in Canvas · 2 members · Studio › Launch");
    expect(root.querySelector(".msg-thread")?.getAttribute("aria-label")).toBe("Discussion: Launch plan in Canvas");
    const open = button(/^Open Launch plan in Canvas$/);
    expect(open?.textContent).toBe("Open in Canvas");
    await press(open);
    expect(world.opened).toEqual([{ app: CANVAS, key: "launch", context: { account: "acct", org: "org1", workspace: "acct/ws1", project: "p1" } }]);
  });

  it("says plainly that its app is not installed, and offers no way in", async () => {
    world.apps = [{ id: NOTES, name: "Notes", enabled: true }];
    await mount({ conversation: "d1" });
    expect(root.querySelector(".msg-thread")?.textContent).toContain("Canvas is not installed in this workspace, so this item cannot be opened here.");
    expect(button(/^Open Launch plan/)).toBeUndefined();
  });

  it("still offers it when Mini cannot say which apps are there", async () => {
    world.apps = new Error("offline");
    await mount({ conversation: "d1" });
    expect(button(/^Open Launch plan in Canvas$/)).toBeTruthy();
  });

  it("is a discussion in its members panel too", async () => {
    await mount({ conversation: "d1" });
    await press(button(/^Members$/));
    expect(document.body.textContent).toContain("2 in Launch plan in Canvas");
    expect(document.body.textContent).toContain("Only whoever started the discussion");
  });
});

describe("a link to an item in a message", () => {
  const to = (key: string, more = "&ws=ws1", app = CANVAS) => `mini://open?app=${app}&item=${key}${more}`;
  const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".msg-body .msg-item-link")];
  const body = () => root.querySelector(".msg-body");
  const read = async (text: string) => { world.body = text; await mount({ conversation: "c1" }); await act(async () => { await new Promise((r) => setTimeout(r, 60)); }); await settle(); };

  it("reads as the item, by the name its workspace has for it, and opens it with its key alone", async () => {
    world.shelf = entry(CANVAS, "kept", "Kept board");
    world.convs = [conv("c1", "general")];
    await read(`@{user:amy} see ${to("launch")} and (${to("kept", "&ws=ws1")}).`);
    expect(body()?.textContent).toBe("@Amy see Launch plan · Canvas and (Kept board · Canvas).");
    expect(chips().map((b) => [b.type, b.getAttribute("aria-label")])).toEqual([["button", "Open Launch plan in Canvas"], ["button", "Open Kept board in Canvas"]]);
    // Two links to one place are one read of its shelf.
    expect(world.shelfReads).toBe(1);
    await press(chips()[0]);
    expect(world.opened).toEqual([{ app: CANVAS, key: "launch", context: { account: "acct", org: "org1", workspace: "acct/ws1" } }]);
  });

  it("leaves a web address in the words one can press, without the sentence around it", async () => {
    await read(`Both are at https://example.com/headlines. See ${to("launch")}`);
    const links = [...(body()?.querySelectorAll("a") ?? [])];
    expect(links.map((a) => [a.textContent, a.getAttribute("href"), a.target, a.rel])).toEqual([["https://example.com/headlines", "https://example.com/headlines", "_blank", "noopener noreferrer"]]);
    expect(body()?.textContent).toBe("Both are at https://example.com/headlines. See Launch plan · Canvas");
  });

  it("to a message says who wrote it and what it says, for a reader who may read it, and follows a correction", async () => {
    const link = to("message%3Ac7%2Fm9", "&ws=ws1", "dev.mini.portal"), hidden = to("message%3Ac8%2Fm1", "&ws=ws1", "dev.mini.portal");
    world.linked = { m9: { from: "user:bea", body: "The hall is free\non Monday." } };
    await read(`See ${link} and ${hidden}`);
    expect(chips().map((b) => b.textContent)).toEqual(["Bea Lund The hall is free on Monday.", "A message in Portal"]);
    expect(chips().map((b) => b.getAttribute("aria-label"))).toEqual(["Open the message from Bea Lund: The hall is free on Monday.", "Open a message in Portal"]);
    expect(world.asked).toEqual([["acct", "org1", "c7", "m9"], ["acct", "org1", "c8", "m1"]]);
    await press(chips()[0]);
    expect(world.opened).toEqual([{ app: "dev.mini.portal", key: "message:c7/m9", context: { account: "acct", org: "org1", workspace: "acct/ws1" } }]);

    const changed = async (message: string) => { await act(async () => { for (const f of world.hear) f({ action: "message.changed", account: "acct", orgId: "acct/org1", targetId: "c7", detail: { message, seq: 4 } }); }); await settle(); };
    world.linked = { m9: { from: "user:bea", body: "The hall is free on Tuesday." } };
    await changed("m2");
    expect(chips()[0]?.textContent).toContain("Monday");
    await changed("m9");
    expect(chips()[0]?.textContent).toBe("Bea Lund The hall is free on Tuesday.");
    world.linked = { m9: { from: "user:bea", body: "This message was taken back." } };
    await changed("m9");
    expect(chips()[0]?.textContent).toBe("Bea Lund This message was taken back.");
    // Nobody may read it any more: nothing of it stays.
    world.linked = {};
    await changed("m9");
    expect(chips()[0]?.textContent).toBe("A message in Portal");
  });

  it("to a message in a workspace the reader is not in asks for nothing", async () => {
    await read(to("message%3Ac7%2Fm9", "&ws=ws9", "dev.mini.portal"));
    expect(chips()[0]?.textContent).toBe("A message in Portal");
    expect(world.asked).toEqual([]);
  });

  it("opens in the project it names, where the reader sees that project", async () => {
    await read(to("launch", "&ws=ws1&prj=p1"));
    await press(chips()[0]);
    expect(world.opened).toEqual([{ app: CANVAS, key: "launch", context: { account: "acct", org: "org1", workspace: "acct/ws1", project: "p1" } }]);
  });

  it("says only the app when the name is not known, and never the key", async () => {
    await read(to("brd_9f2"));
    expect(body()?.textContent).toBe("An item in Canvas");
    expect(chips()[0]?.getAttribute("aria-label")).toBe("Open an item in Canvas");
    expect(root.innerHTML).not.toContain("brd_9f2");
  });

  it("opens nothing for a workspace or a project the reader is not in, and says one thing about both", async () => {
    await read(`${to("launch", "&ws=ws9")} ${to("launch", "&ws=ws1&prj=p9")}`);
    expect(chips().map((b) => b.textContent)).toEqual(["An item in Canvas", "An item in Canvas"]);
    const { ToastHost } = await import("./kitx"), at = document.createElement("div");
    act(() => render(h(ToastHost, {}), at));
    for (const b of chips()) {
      await press(b);
      expect(at.textContent).toMatch(/^That link is for a workspace you are not in\./);
    }
    act(() => render(null, at));
    expect(world.opened).toEqual([]);
    expect(world.shelfReads).toBe(0);
  });

  it.each([
    ["too long", to("k".repeat(121))],
    ["a control character", to("a%0Ab")],
    ["a param said twice", to("a", "&ws=ws1&ws=ws1")],
    ["a param of the app's own", to("a", "&go=s1:2")],
    ["a page of Mini", to("a", "", "core")],
    ["markup", "<img src=x onerror=alert(1)> <a href='mini://open?app=dev.mini.canvas'>x</a>"],
  ])("stays the text it was when it is not a right link: %s", async (_what, text) => {
    await read(text);
    expect(chips()).toEqual([]);
    expect(body()?.textContent).toBe(text);
    expect(body()?.querySelector("a, img")).toBeNull();
  });

  it("is plain text while it is being written", async () => {
    await read("Hi");
    const box = root.querySelector<HTMLTextAreaElement>(".msg-thread textarea");
    if (!box) throw new Error("no composer");
    await act(async () => { box.value = to("launch"); box.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(box.value).toBe(to("launch"));
    expect(root.querySelector(".msg-item-link")).toBeNull();
  });
});

describe("a new channel", () => {
  it("cannot be given a title that Mini keeps for discussions", async () => {
    await mount();
    await press(button(/^New$/));
    await press(button(/^Channel$/));
    await type(document.querySelector<HTMLInputElement>('input[placeholder="design-reviews"]'), "comments:dev.mini.canvas:launch");
    await press(button(/^Create channel$/));
    expect(document.body.textContent).toContain("Mini keeps titles that start with “comments:” for its own discussions.");
    expect(world.created).toEqual([]);
  });
});
