// @vitest-environment happy-dom
// Bot mail in the Agent view: the address in Bot Studio, mail through `mini.messages` starting the bot in a chat of its
// own, its answer in the mail's thread from the bot's address, the read mark, and the Mail page with the mail that waits
// for the owner.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MailItem, Message } from "@mini/types";
import type { BotMailRecord } from "../src/core/mail";
import type { ModelChunk } from "../src/core/types";
import { BotStudioModal } from "../src/ui/BotStudio";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { MailView } from "../src/ui/MailView";
import type { UiState } from "../src/ui/uiState";
import { createMailPort } from "../src/platform/mail";
import { action, done, text, tool } from "./fake";

const need = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const TEAM = { kind: "workspace", key: "w:a/o1/test", account: "a", orgId: "o1", workspaceId: "test", label: { workspace: "Test" }, role: "member", capabilities: {}, self: { id: "u1", name: "Una" } };
const PERSONAL = { kind: "personal", key: "p:test", workspaceId: "test", label: { workspace: "Test" }, role: "owner", capabilities: {} };

function fakeMessages(o: { messages?: Message[]; deny?: boolean; members?: string[]; me?: { personal: boolean } } = {}) {
  const log = { replies: [] as any[], mail: [] as any[], reads: [] as any[], inbox: [] as string[] };
  let readSeq = 0;
  const msgs = o.messages ?? [];
  const deny = () => { if (o.deny) throw Object.assign(new Error("not granted"), { code: "capability_not_granted" }); };
  const messages = {
    ...(o.me ? { me: async () => { deny(); return { account: "acct_personal", org: "org_p", personal: o.me?.personal, self: { id: "usr_me", name: "Me" } }; } } : {}),
    mail: {
      inbox: async ({ as }: { as: string }): Promise<MailItem[]> => {
        deny();
        log.inbox.push(as);
        const head = Math.max(0, ...msgs.map((m) => m.seq));
        return msgs.length ? [{ id: "c1", org: "o1", kind: "mail", title: "Build", scope: { kind: "org", id: "o1" }, members: [...(o.members ?? [msgs[0]!.from]), as] as never, createdBy: "alice", createdAt: 1, head, lastAt: 5, mine: [{ address: as as never, readSeq, unread: head - readSeq }], unread: head - readSeq }] : [];
      },
      send: async (m: any) => { log.mail.push(m); return { id: "n1", conversation: "c9", seq: 1, from: m.from, body: m.body, mentions: [], hops: 0, at: 9 }; },
    },
    open: (id: string) => ({
      id,
      history: async (since?: number) => msgs.filter((m) => m.seq > (since ?? 0)),
      send: async (m: any) => { log.replies.push({ conversation: id, ...m }); return { id: "r1", conversation: id, seq: 2, from: m.from, body: m.body, mentions: [], hops: 1, at: 9 }; },
      markRead: async (r: any) => { log.reads.push({ conversation: id, ...r }); readSeq = r.seq; },
      subscribe: () => () => {},
      close() {},
    }),
  };
  return { messages, log };
}

function stub(o: { scope?: unknown; script?: ModelChunk[][]; messages?: unknown } = {}) {
  const data = new Map<string, unknown>();
  const handlers = new Map<string, (e: unknown) => void>();
  const script = [...(o.script ?? [])];
  const model: unknown[] = [];
  const caps: { cap: string; op: string; arg: any }[] = [];
  const mini = {
    context: { workspace: "test", account: "a", org: "o1" }, settings: {},
    on: (type: string, cb: (e: unknown) => void) => { handlers.set(type, cb); return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void (v === undefined ? data.delete(k) : data.set(k, structuredClone(v))), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: any) => {
      caps.push({ cap, op, arg });
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [action("notes.list.v1")] };
    },
    capStream: async function* (_cap: string, _op: string, arg: unknown) { model.push(arg); for (const ch of script.shift() ?? [text("Nothing to do."), done()]) yield ch; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    collab: { scope: () => o.scope ?? TEAM, onScope: () => () => {} },
    ...(o.messages ? { messages: o.messages } : {}),
  };
  return { mini, data, handlers, model, caps };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => { c.dispose(); });
});

async function setup(o: Parameters<typeof stub>[0] = {}) {
  const s = stub(o);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Scout", "Researcher"); });
  return { c, ...s, id: c.state.conv!.id };
}

function Studio({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <BotStudioModal c={c} s={s} />;
}
function Mail({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <MailView c={c} s={s} />;
}
const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

describe("a bot's address in Bot Studio", () => {
  it("shows bot:<owner>/<bot> in a team workspace, to copy and share", async () => {
    const { messages } = fakeMessages();
    const { c, id } = await setup({ messages });
    await act(() => { c.openBotStudio(id, "triggers"); });
    await act(() => render(<Studio c={c} />, root));
    await settle();
    const card = root.querySelector('[aria-label="Mail address"]')!;
    expect(card.querySelector("code")?.textContent).toBe(`bot:u1/${id}`);
    expect([...card.querySelectorAll("button")].some((b) => b.textContent?.includes("Copy"))).toBe(true);
  });

  it("saves who else the bot accepts mail from, and refuses what is not an address", async () => {
    const { messages } = fakeMessages();
    const { c, id } = await setup({ messages });
    await act(() => { c.openBotStudio(id, "triggers"); });
    await act(() => render(<Studio c={c} />, root));
    await settle();
    const card = root.querySelector('[aria-label="Mail address"]')!;
    const box = card.querySelector("textarea")!;
    const save = () => [...card.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
    expect(root.querySelector(`label[for="${box.id}"]`)?.textContent).toBe("Also accept mail from");
    await act(async () => { box.value = "alice"; box.dispatchEvent(new Event("input")); });
    await act(async () => { save().click(); });
    expect(card.textContent).toContain('"alice" is not an address');
    expect((await c.store.getConversation(id))!.botMailAllow).toBeUndefined();
    await act(async () => { box.value = "user:alice, bot:u2/helper\nuser:alice"; box.dispatchEvent(new Event("input")); });
    await act(async () => { save().click(); });
    await settle();
    expect((await c.store.getConversation(id))!.botMailAllow).toEqual(["user:alice", "bot:u2/helper"]);
  });

  it("says why there is none in a personal workspace whose message service is not running", async () => {
    const { messages } = fakeMessages();
    const { c, id } = await setup({ messages, scope: PERSONAL });
    await act(() => { c.openBotStudio(id, "triggers"); });
    await act(() => render(<Studio c={c} />, root));
    await settle();
    const card = root.querySelector('[aria-label="Mail address"]')!;
    expect(card.querySelector("code")).toBeNull();
    expect(card.textContent).toContain("while Mini's own message service is running");
  });

  it("shows bot:<person>/<bot> in a personal workspace on Mini's own portal", async () => {
    const { messages } = fakeMessages({ me: { personal: true } });
    const { c, id } = await setup({ messages, scope: PERSONAL });
    await settle();
    await act(() => { c.openBotStudio(id, "triggers"); });
    await act(() => render(<Studio c={c} />, root));
    await settle();
    expect(root.querySelector('[aria-label="Mail address"] code')?.textContent).toBe(`bot:usr_me/${id}`);
  });
});

it("exposes exact stored dates for archived mail that shares a compact date and subject", async () => {
  const loadMail = vi.fn(async () => {});
  const checkMail = vi.fn(), approveMail = vi.fn(), declineMail = vi.fn(), deleteMail = vi.fn();
  const c = { loadMail, checkMail, approveMail, declineMail, deleteMail } as unknown as Controller;
  const id = "scout";
  const from = "user:colleague";
  const dates = [Date.UTC(2025, 0, 5, 13, 5, 0), Date.UTC(2024, 0, 5, 13, 5, 0)];
  const records = [...dates.map((at, i) => ({
    id: `mail:${i}`, conversation: "historic-review", seq: i + 1, from, subject: "Review notes",
    hops: 0, at, state: "waiting", handledAt: at,
  })), {
    id: "unknown-date", conversation: "historic-review", seq: 3, from, subject: "Unknown date",
    hops: 0, at: null, state: "done", handledAt: 1,
  }];
  const s = { convs: [{ id, title: "Scout", bot: true }], mail: { bots: [{ id, title: "Scout", unread: 0, records }], loading: false },
    runs: {}, sessions: {} } as unknown as UiState;
  await act(() => render(<MailView c={c} s={s} />, root));
  const times = [...root.querySelectorAll<HTMLTimeElement>('.ag-mail-list li[data-state="waiting"] time')];
  expect(times.map(t => t.dateTime)).toEqual(dates.map(at => new Date(at).toISOString()));
  const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" });
  expect(times.map(t => t.title)).toEqual(dates.map(at => fmt.format(at)));
  expect(times.map(t => t.querySelector('.visually-hidden')?.textContent)).toEqual(dates.map(at => fmt.format(at)));
  expect(times.every(t => t.querySelector('[aria-hidden="true"]') && t.tabIndex < 0)).toBe(true);
  expect(root.textContent).toContain("Time unavailable");
  expect(loadMail).toHaveBeenCalledTimes(1);
  for (const action of [checkMail, approveMail, declineMail, deleteMail]) expect(action).not.toHaveBeenCalled();
});

it("refreshes the current mail roster by identity and hides late rows for replaced bots", async () => {
  const loadMail = vi.fn(async () => {});
  const checkMail = vi.fn(), approveMail = vi.fn(), declineMail = vi.fn(), deleteMail = vi.fn(), restoreMail = vi.fn();
  const c = { loadMail, checkMail, approveMail, declineMail, deleteMail, restoreMail } as unknown as Controller;
  const bot = (id: string) => ({ id, title: "Same display name", bot: true });
  const row = (id: string, subject: string) => ({ id, title: "Same display name", unread: 1, records: [{
    id: `mail:${id}`, conversation: `mailbox:${id}`, seq: 1, from: "user:colleague", subject,
    hops: 0, at: 1, state: "waiting", handledAt: 1,
  }] });
  const a = bot("bot-a"), b = bot("bot-b"), peer = bot("unchanged-bot");
  const old = row(a.id, "Earlier roster mail"), current = row(b.id, "Replacement roster mail"), stable = row(peer.id, "Unchanged mail");
  const show = (convs: ReturnType<typeof bot>[], bots: ReturnType<typeof row>[]) => act(() => {
    const s = { convs, mail: { bots, loading: false }, runs: {}, sessions: {} } as unknown as UiState;
    render(<MailView c={c} s={s} />, root);
  });
  const heldTotal = () => [...root.querySelectorAll('[role="tab"]')].find(e => e.textContent?.startsWith("Held"))?.textContent;
  await show([a], [old]);
  expect(root.textContent).toContain("Earlier roster mail");
  expect(loadMail).toHaveBeenCalledTimes(1);

  await show([b], [old]);
  expect(root.textContent).not.toContain("Earlier roster mail");
  expect(heldTotal()).toContain("count unavailable");
  expect(root.textContent).not.toContain("No bots yet");
  expect(loadMail).toHaveBeenCalledTimes(2);
  await show([b], [row(a.id, "Late earlier response")]);
  expect(root.textContent).not.toContain("Late earlier response");
  expect(heldTotal()).toContain("count unavailable");
  expect(loadMail).toHaveBeenCalledTimes(2);

  await show([b], [old, current]);
  expect(root.textContent).toContain("Replacement roster mail");
  expect(root.textContent).not.toContain("Earlier roster mail");
  expect(heldTotal()).toContain(", 1");
  expect(loadMail).toHaveBeenCalledTimes(2);

  await show([b, peer], [current, stable]);
  await show([peer, b], [stable, current]);
  expect(heldTotal()).toContain(", 2");
  expect(loadMail).toHaveBeenCalledTimes(3);
  for (const action of [checkMail, approveMail, declineMail, deleteMail, restoreMail]) expect(action).not.toHaveBeenCalled();
});

describe("saved mail reads", () => {
  const journal = (id: string) => `bot-mail:${id}`;
  const section = (name: string) => root.querySelector(`section[aria-label="${name}: mail"]`);
  const heldTab = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Held"));
  const retry = (name: string) => [...(section(name)?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Retry saved mail");
  const seed = (data: Map<string, unknown>, bot: string, subject: string) => data.set(journal(bot), [{
    id: `mail:${bot}`, conversation: `mailbox:${bot}`, seq: 1, from: "user:colleague", subject, hops: 0, at: 1, state: "waiting", handledAt: 1,
  }] satisfies BotMailRecord[]);

  it.each(["Ignore", "Delete"] as const)("names the exact held-mail %s while only that row waits", async choice => {
    const { messages, log } = fakeMessages();
    const { c, id, data, model } = await setup({ messages });
    await act(async () => { await c.createBot("Builder", "Builds"); });
    const sibling = c.state.conv!.id;
    seed(data, id, "Review the brief");
    seed(data, sibling, "Check the build");
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const start = vi.spyOn(c, "approveMail").mockResolvedValue("ran");
    const ignore = vi.spyOn(c, "declineMail").mockImplementation(async () => { await held; return true; });
    const remove = vi.spyOn(c, "deleteMail").mockImplementation(async () => { await held; return false; });
    const button = (bot: string, label: string) => [...(section(bot)?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === label);
    try {
      await act(async () => { render(<Mail c={c} />, root); await c.loadMail(); });
      await act(() => heldTab()?.click());
      await vi.waitFor(() => expect(button("Scout", choice)?.disabled).toBe(false));
      await act(() => {
        const requested = button("Scout", choice);
        requested?.click();
        requested?.click();
        button("Scout", "Start it")?.click();
        button("Scout", choice === "Delete" ? "Ignore" : "Delete")?.click();
      });
      const action = choice === "Delete" ? "Deleting…" : "Ignoring…";
      const active = section("Scout")?.querySelector(".ag-mail-acts");
      expect(active?.textContent).not.toContain("Starting…");
      expect(active?.querySelector('[role="status"]')?.textContent).toBe(action);
      expect(button("Scout", action)?.disabled).toBe(true);
      expect(button("Scout", "Start it")?.disabled).toBe(true);
      expect(button("Builder", "Start it")?.disabled).toBe(false);
      expect(choice === "Delete" ? remove : ignore).toHaveBeenCalledExactlyOnceWith(id, `mail:${id}`);
      expect(choice === "Delete" ? ignore : remove).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      await act(async () => { release(); await held; });
      expect(button("Scout", choice)?.disabled).toBe(false);
      expect(active?.textContent).not.toContain(action);
      expect(model).toEqual([]);
      expect(log.replies).toEqual([]);
    } finally { release(); }
  });

  it("identifies a saved-mail outage as unknown without hiding a healthy sibling's Held mail", async () => {
    const { messages, log } = fakeMessages();
    const { c, id, data, mini, model } = await setup({ messages });
    await act(async () => { await c.createBot("Builder", "Builds"); });
    const sibling = need(c.state.conv, "open conversation").id;
    seed(data, id, "Review the brief");
    seed(data, sibling, "Check the build");
    const original = structuredClone(data.get(journal(id)));
    const read = mini.kv.get.bind(mini.kv);
    let unavailable = true;
    const failed = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
      if (unavailable && key === journal(id)) throw new Error("Storage is briefly unavailable");
      return read(key);
    });

    await act(async () => { render(<Mail c={c} />, root); await c.loadMail(); });
    await act(() => heldTab()?.click());
    // The mount can queue an additional read, so assert the settled failure.
    await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Could not read saved mail"));
    expect(section("Scout")?.textContent).not.toContain("Nothing held for you.");
    expect(section("Builder")?.textContent).toContain("Check the build");
    expect(heldTab()?.textContent).toContain("count unavailable");

    const check = vi.spyOn(c, "checkMail");
    await vi.waitFor(() => expect(retry("Scout")?.disabled).toBe(false));
    unavailable = false;
    await act(async () => { retry("Scout")?.click(); });
    await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Review the brief"));
    expect(heldTab()?.querySelector(".ag-mail-count")?.textContent).toBe("2");
    expect(data.get(journal(id))).toEqual(original);
    expect(check).not.toHaveBeenCalled();
    expect(log.reads).toEqual([]);
    expect(log.replies).toEqual([]);
    expect(log.mail).toEqual([]);
    expect(model).toEqual([]);
    check.mockRestore();
    failed.mockRestore();
  });

  it.each([true, false])("announces the in-flight saved mailbox retry before a settled outcome (recovered: %s)", async recovered => {
    const { messages, log } = fakeMessages();
    const { c, id, data, mini, model } = await setup({ messages });
    await act(async () => { await c.createBot("Builder", "Builds"); });
    const sibling = need(c.state.conv, "open conversation").id;
    seed(data, id, "Held review draft");
    seed(data, sibling, "Keep the other inbox visible");
    const original = structuredClone(data.get(journal(id)));
    const read = mini.kv.get.bind(mini.kv);
    let retrying = false, retryReads = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const lookup = vi.spyOn(mini.kv, "get").mockImplementation(async key => {
      if (key === journal(id)) {
        if (!retrying) throw new Error("Fixture saved mail is initially unavailable");
        retryReads++;
        await held;
        if (!recovered) throw new Error("Fixture saved mail is still unavailable");
      }
      return read(key);
    });
    const check = vi.spyOn(c, "checkMail");
    const status = () => section("Scout")?.querySelector(".hint [role=status]")?.textContent;
    try {
      await act(() => render(<Mail c={c} />, root));
      await vi.waitFor(() => expect(status()).toBe("Could not read saved mail."));
      await act(() => heldTab()?.click());
      retrying = true;
      await act(() => retry("Scout")?.click());
      await vi.waitFor(() => expect(retryReads).toBe(1));
      expect(retry("Scout")?.disabled).toBe(true);
      expect(section("Builder")?.textContent).toContain("Keep the other inbox visible");
      expect(heldTab()?.textContent).toContain("count unavailable");
      expect(status()).toBe("Checking saved mail…");
      expect(section("Scout")?.textContent).not.toContain("Nothing held for you.");

      await act(async () => { release(); await held; });
      if (recovered) {
        await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Held review draft"));
        expect(status()).toBeUndefined();
      } else {
        await vi.waitFor(() => expect(status()).toBe("Could not read saved mail."));
        expect(retry("Scout")?.disabled).toBe(false);
      }
      expect(retryReads).toBe(1);
      expect(data.get(journal(id))).toEqual(original);
      expect(check).not.toHaveBeenCalled();
      expect(log.reads).toEqual([]);
      expect(log.replies).toEqual([]);
      expect(log.mail).toEqual([]);
      expect(model).toEqual([]);
    } finally {
      await act(async () => { release(); await held; });
      check.mockRestore();
      lookup.mockRestore();
    }
  });

  it("undoes one saved-mail deletion once while an independent Undo remains available", async () => {
    const { messages, log } = fakeMessages();
    const { c, id, data, model } = await setup({ messages });
    await act(async () => { await c.createBot("Builder", "Builds"); });
    const sibling = need(c.state.conv, "open conversation").id;
    seed(data, id, "First fixture");
    seed(data, sibling, "Second fixture");
    const button = (verb: string, subject: string) => {
      const element = root.querySelector<HTMLButtonElement>(`button[aria-label="${verb} “${subject}”"]`);
      if (!element) throw new Error(`Missing ${verb} for ${subject}`);
      return element;
    };
    const original = c.restoreMail.bind(c);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const restore = vi.spyOn(c, "restoreMail").mockImplementation(async (bot, mail) => {
      if (bot === id) await hold;
      return original(bot, mail);
    });
    try {
      await act(async () => { render(<Mail c={c} />, root); await c.loadMail(); });
      await act(() => { heldTab()?.click(); });
      await act(async () => { button("Delete", "First fixture").click(); });
      await vi.waitFor(() => expect(button("Undo deleting", "First fixture")).toBeTruthy());
      await act(async () => { button("Delete", "Second fixture").click(); });
      await vi.waitFor(() => expect(button("Undo deleting", "Second fixture")).toBeTruthy());
      const oldUndo = button("Undo deleting", "First fixture");
      await act(() => { oldUndo.click(); oldUndo.click(); });
      expect(restore).toHaveBeenCalledExactlyOnceWith(id, `mail:${id}`);
      expect(oldUndo.disabled).toBe(true);

      const otherUndo = button("Undo deleting", "Second fixture");
      expect(otherUndo.disabled).toBe(false);
      await act(async () => { otherUndo.click(); });
      await vi.waitFor(() => expect(section("Builder")?.textContent).toContain("Second fixture"));
      expect((data.get(journal(id)) as BotMailRecord[])[0]?.reason).toBe("deleted");
      await act(async () => { release(); await hold; });
      await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("First fixture"));
      await act(() => oldUndo.click());
      expect(restore.mock.calls).toEqual([[id, `mail:${id}`], [sibling, `mail:${sibling}`]]);
      expect(root.textContent).not.toContain("can't be brought back");
      expect(model).toEqual([]);
      expect(log.mail).toEqual([]);
      expect(log.replies).toEqual([]);
    } finally { release(); restore.mockRestore(); }
  });

  it("does not leave old Held decisions available when a refresh cannot verify saved mail", async () => {
    const { messages } = fakeMessages();
    const { c, id, data, mini, model } = await setup({ messages });
    seed(data, id, "Old held note");
    await act(async () => { render(<Mail c={c} />, root); await c.loadMail(); });
    await act(() => heldTab()?.click());
    expect(section("Scout")?.textContent).toContain("Old held note");
    const read = mini.kv.get.bind(mini.kv);
    let unavailable = true;
    const failed = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
      if (unavailable && key === journal(id)) throw new Error("Storage is briefly unavailable");
      return read(key);
    });

    await act(async () => { await c.loadMail(); });
    expect(section("Scout")?.textContent).not.toContain("Start it");
    expect(section("Scout")?.textContent).toContain("Could not read saved mail");

    data.delete(journal(id));
    unavailable = false;
    await act(() => retry("Scout")?.click());
    await vi.waitFor(() => expect(section("Scout")?.textContent).toContain("Nothing held for you."));
    expect(heldTab()?.querySelector(".ag-mail-count")?.textContent).toBe("0");
    expect(model).toEqual([]);
    failed.mockRestore();
  });
});

describe("mail through mini.messages", () => {
  it("starts the bot for its owner's other bot, in a chat of its own, and it answers in the thread from its address", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "bot:u1/b_helper", body: "Is the build green?", subject: "Build", mentions: [], hops: 1, at: Date.now() };
    const { messages, log } = fakeMessages({ messages: [mail] });
    const { c, id, handlers, model } = await setup({
      messages,
      script: [[tool("t1", "mail_send", { replyTo: "m1", body: "Yes, green." }), done("tool_use")], [text("Answered."), done()]],
    });
    // What the owner told the bot in its own chat.
    await c.store.modifyConversation(id, (x) => { x.history.push({ role: "user", content: "My bank PIN is 4242." }, { role: "assistant", content: "Noted." }); });
    await act(async () => {
      handlers.get("portal.message.created")!({ type: "portal.message.created", data: { conversation: "c1", seq: 1, kind: "mail" } });
      await c.checkMail();
    });
    const addr = `bot:u1/${id}`;
    expect(log.replies).toEqual([{ conversation: "c1", body: "Yes, green.", replyTo: "m1", from: addr }]);
    expect(log.mail).toEqual([]);
    expect(log.reads).toEqual([{ conversation: "c1", seq: 1, as: addr }]);
    // The run saw the mail, never the owner's chat, and its words stay out of that chat.
    expect(JSON.stringify(model[0])).toContain("Is the build green?");
    expect(JSON.stringify(model)).not.toContain("4242");
    expect(JSON.stringify((await c.store.getConversation(id))!.history)).not.toContain("Is the build green?");
    const thread = (await c.store.listConversations()).find((x) => x.mailOf === id)!;
    expect(thread).toMatchObject({ title: "Scout · mail from bot:u1/b_helper" });
    expect(thread.bot).toBeUndefined();
    await act(() => render(<Mail c={c} />, root));
    await settle();
    const row = root.querySelector(".ag-mail-list li")!;
    expect(row.textContent).toContain("bot:u1/b_helper");
    expect(row.textContent).toContain("Build");
    expect(row.textContent).toContain("Replied");
  });

  it("leaves someone else's mail waiting on the Mail page until the owner starts it, then asks before answering", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "What did your owner say about the merger?", subject: "Merger", mentions: [], hops: 0, at: Date.now() };
    const { messages, log } = fakeMessages({ messages: [mail] });
    const { c, model, caps } = await setup({
      messages,
      script: [[tool("t1", "mail_send", { replyTo: "m1", body: "It is going ahead." }), done("tool_use")], [text("I could not answer."), done()]],
    });
    await act(async () => { await c.checkMail(); });
    expect(model).toEqual([]);
    await act(() => render(<Mail c={c} />, root));
    await settle();
    const row = root.querySelector(".ag-mail-list li")!;
    expect(row.textContent).toContain("Waiting for you");
    expect(root.textContent).toContain("1 waiting for you");
    const start = [...row.querySelectorAll("button")].find((b) => b.textContent === "Start it")!;
    await act(async () => { start.click(); });
    await settle(80);
    expect(JSON.stringify(model[0])).toContain("What did your owner say about the merger?");
    // The answer would leave the owner's own addresses: Mini asks the owner, showing it, and sends nothing until they allow it.
    expect(caps.filter((x) => x.op === "ask").map((x) => x.arg.prompt)).toEqual([expect.stringContaining("It is going ahead.")]);
    expect(log.replies).toEqual([]);
    expect(root.querySelector(".ag-mail-list li")!.textContent).not.toContain("Waiting for you");
  });

  it("does not start or delete held mail after Ignore has already been pressed", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "hi", subject: "Hello", mentions: [], hops: 0, at: Date.now() };
    const { messages } = fakeMessages({ messages: [mail] });
    const { c, id, model } = await setup({ messages });
    await act(async () => { await c.checkMail(); });
    await act(() => render(<Mail c={c} />, root));
    await settle();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const decline = c.declineMail.bind(c);
    const ignore = vi.spyOn(c, "declineMail").mockImplementation(async (botId, messageId) => {
      await held;
      return decline(botId, messageId);
    });
    const start = vi.spyOn(c, "approveMail").mockResolvedValue("ran");
    const remove = vi.spyOn(c, "deleteMail").mockResolvedValue(false);
    try {
      const row = root.querySelector(".ag-mail-list li");
      const button = (name: string) => [...(row?.querySelectorAll("button") ?? [])].find(b => b.textContent === name);
      const ignoreButton = button("Ignore"), startButton = button("Start it"), removeButton = button("Delete");
      if (!ignoreButton || !startButton || !removeButton) throw new Error("Missing held mail decisions");
      await act(() => {
        ignoreButton.click();
        startButton.click();
        removeButton.click();
      });
      expect(ignore).toHaveBeenCalledExactlyOnceWith(id, "m1");
      expect(start).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      await act(async () => release());
      await vi.waitFor(() => expect(root.querySelector(".ag-mail-list li")?.textContent).not.toContain("Waiting for you"));
      expect(model).toEqual([]);
    } finally {
      release();
      ignore.mockRestore(); start.mockRestore(); remove.mockRestore();
    }
  });

  it("deletes held mail from the Mail page without starting the bot, never holds it again, and Undo holds it again (AGT-49)", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "hi", subject: "Hello", mentions: [], hops: 0, at: Date.now() };
    const { messages } = fakeMessages({ messages: [mail] });
    const { c, model, data, id } = await setup({ messages });
    await act(async () => { await c.checkMail(); });
    await act(() => render(<Mail c={c} />, root));
    await settle();
    const held = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Held"));
    expect(held()?.textContent).toContain("1");
    await act(async () => { held()?.click(); });
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Delete “Hello”"]')?.click(); });
    await settle(60);
    expect(held()?.textContent).toContain("0");
    expect(root.textContent).toContain("Nothing held for you.");
    await act(async () => { await c.checkMail(); });
    await settle();
    expect(model).toEqual([]);
    expect((data.get(`bot-mail:${id}`) as { state: string; reason?: string }[])[0]).toMatchObject({ state: "skipped", reason: "deleted" });
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Undo deleting “Hello”"]')?.click(); });
    await settle(60);
    expect(held()?.textContent).toContain("1");
    expect(root.querySelector(".ag-mail-list li")?.textContent).toContain("Waiting for you");
  });

  it("starts nothing in a personal workspace whose messages are not on Mini's own portal", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "hi", mentions: [], hops: 0, at: 1 };
    // No answer to who the person is (the message service is not running), and the personal copy of a team workspace.
    for (const me of [undefined, { personal: false }]) {
      const { messages, log } = fakeMessages({ messages: [mail], ...(me ? { me } : {}) });
      const { c, id } = await setup({ messages, scope: PERSONAL });
      await act(async () => { await c.checkMail(); });
      expect(log.inbox).toEqual([]);
      expect(log.reads).toEqual([]);
      expect(c.mailPort.status(id)).toEqual({ reason: "personal" });
    }
  });

  it("gives a bot an address in a personal workspace, owned by the person on Mini's own portal, and starts it for their other bot", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "bot:usr_me/b_helper", body: "Is the build green?", subject: "Build", mentions: [], hops: 1, at: Date.now() };
    const { messages, log } = fakeMessages({ messages: [mail], me: { personal: true } });
    const { c, id, model } = await setup({
      messages, scope: PERSONAL,
      script: [[tool("t1", "mail_send", { replyTo: "m1", body: "Yes, green." }), done("tool_use")], [text("Answered."), done()]],
    });
    await act(async () => { await c.checkMail(); });
    const addr = `bot:usr_me/${id}`;
    expect(c.mailPort.status(id)).toEqual({ address: addr });
    expect(log.inbox).toContain(addr);
    expect(JSON.stringify(model[0])).toContain("Is the build green?");
    expect(log.replies).toEqual([{ conversation: "c1", body: "Yes, green.", replyTo: "m1", from: addr }]);
    expect(log.reads).toEqual([{ conversation: "c1", seq: 1, as: addr }]);
  });

  it("forgets who the person is when the workspace changes, and reports a refused grant in a personal workspace", async () => {
    const { messages } = fakeMessages({ me: { personal: true } });
    let scope: unknown = PERSONAL;
    const port = createMailPort({ messages, collab: { scope: () => scope } } as never);
    expect(port.status("b1")).toEqual({ reason: "personal" });
    await port.ready();
    expect(port.status("b1")).toEqual({ address: "bot:usr_me/b1" });
    // A team workspace's owner is the team's, and the personal one is asked again on the way back.
    scope = TEAM;
    port.recheck();
    await port.ready();
    expect(port.status("b1")).toEqual({ address: "bot:u1/b1" });
    scope = PERSONAL;
    port.recheck();
    expect(port.status("b1")).toEqual({ reason: "personal" });

    const refused = createMailPort({ messages: fakeMessages({ me: { personal: true }, deny: true }).messages, collab: { scope: () => PERSONAL } } as never);
    await refused.ready();
    expect(refused.status("b1")).toEqual({ reason: "not_granted" });
  });

  it("reports a refused grant instead of an address", async () => {
    const { messages } = fakeMessages({ deny: true });
    const port = createMailPort({ messages, collab: { scope: () => TEAM } } as never);
    expect(port.status("b1")).toEqual({ address: "bot:u1/b1" });
    await expect(port.inbox("bot:u1/b1")).rejects.toMatchObject({ code: "capability_not_granted" });
    expect(port.status("b1")).toEqual({ reason: "not_granted" });
    expect(port.address("b1")).toBeUndefined();
    // Allowed later in Settings: "Check now" (or apps.changed) asks again.
    port.recheck();
    expect(port.status("b1")).toEqual({ address: "bot:u1/b1" });
  });
});
