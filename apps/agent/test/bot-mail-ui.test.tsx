// @vitest-environment happy-dom
// Bot mail in the Agent view: the address in Bot Studio, mail through `mini.messages` starting the bot, its answer in the
// mail's thread from the bot's address, the read mark, and the Mail page.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MailItem, Message } from "@mini/types";
import type { ModelChunk } from "../src/core/types";
import { BotStudioModal } from "../src/ui/BotStudio";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { MailView } from "../src/ui/MailView";
import { createMailPort } from "../src/platform/mail";
import { action, done, text, tool } from "./fake";

const TEAM = { kind: "workspace", key: "w:a/o1/test", account: "a", orgId: "o1", workspaceId: "test", label: { workspace: "Test" }, role: "member", capabilities: {}, self: { id: "u1", name: "Una" } };
const PERSONAL = { kind: "personal", key: "p:test", workspaceId: "test", label: { workspace: "Test" }, role: "owner", capabilities: {} };

function fakeMessages(o: { messages?: Message[]; deny?: boolean } = {}) {
  const log = { replies: [] as any[], mail: [] as any[], reads: [] as any[], inbox: [] as string[] };
  let readSeq = 0;
  const msgs = o.messages ?? [];
  const deny = () => { if (o.deny) throw Object.assign(new Error("not granted"), { code: "capability_not_granted" }); };
  const messages = {
    mail: {
      inbox: async ({ as }: { as: string }): Promise<MailItem[]> => {
        deny();
        log.inbox.push(as);
        const head = Math.max(0, ...msgs.map((m) => m.seq));
        return msgs.length ? [{ id: "c1", org: "o1", kind: "mail", title: "Build", scope: { kind: "org", id: "o1" }, members: ["user:alice", as as never], createdBy: "alice", createdAt: 1, head, lastAt: 5, mine: [{ address: as as never, readSeq, unread: head - readSeq }], unread: head - readSeq }] : [];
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
  const mini = {
    context: { workspace: "test", account: "a", org: "o1" }, settings: {},
    on: (type: string, cb: (e: unknown) => void) => { handlers.set(type, cb); return () => {}; },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void (v === undefined ? data.delete(k) : data.set(k, structuredClone(v))), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [action("notes.list.v1")] };
    },
    capStream: async function* () { for (const ch of script.shift() ?? [text("Nothing to do."), done()]) yield ch; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    collab: { scope: () => o.scope ?? TEAM, onScope: () => () => {} },
    ...(o.messages ? { messages: o.messages } : {}),
  };
  return { mini, data, handlers };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => c.dispose());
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
    await act(() => { c.openBotStudio(id, "overview"); });
    await act(() => render(<Studio c={c} />, root));
    await settle();
    const card = root.querySelector('[aria-label="Mail address"]')!;
    expect(card.querySelector("code")?.textContent).toBe(`bot:u1/${id}`);
    expect([...card.querySelectorAll("button")].some((b) => b.textContent?.includes("Copy"))).toBe(true);
  });

  it("says why there is none in a personal workspace", async () => {
    const { messages } = fakeMessages();
    const { c, id } = await setup({ messages, scope: PERSONAL });
    await act(() => { c.openBotStudio(id, "overview"); });
    await act(() => render(<Studio c={c} />, root));
    await settle();
    const card = root.querySelector('[aria-label="Mail address"]')!;
    expect(card.querySelector("code")).toBeNull();
    expect(card.textContent).toContain("only in a team workspace");
  });
});

describe("mail through mini.messages", () => {
  it("starts the bot, which answers in the thread from its own address, then marks the mail read", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "Is the build green?", subject: "Build", mentions: [], hops: 0, at: Date.now() };
    const { messages, log } = fakeMessages({ messages: [mail] });
    const { c, id, handlers } = await setup({
      messages,
      script: [[tool("t1", "mail_send", { replyTo: "m1", body: "Yes, green." }), done("tool_use")], [text("Answered Alice."), done()]],
    });
    await act(async () => {
      handlers.get("portal.message.created")!({ type: "portal.message.created", data: { conversation: "c1", seq: 1, kind: "mail" } });
      await c.checkMail();
    });
    const addr = `bot:u1/${id}`;
    expect(log.replies).toEqual([{ conversation: "c1", body: "Yes, green.", replyTo: "m1", from: addr }]);
    expect(log.mail).toEqual([]);
    expect(log.reads).toEqual([{ conversation: "c1", seq: 1, as: addr }]);
    await act(() => render(<Mail c={c} />, root));
    await settle();
    const row = root.querySelector(".ag-mail-list li")!;
    expect(row.textContent).toContain("user:alice");
    expect(row.textContent).toContain("Build");
    expect(row.textContent).toContain("Replied");
  });

  it("starts nothing in a personal workspace", async () => {
    const mail: Message = { id: "m1", conversation: "c1", seq: 1, from: "user:alice", body: "hi", mentions: [], hops: 0, at: 1 };
    const { messages, log } = fakeMessages({ messages: [mail] });
    const { c } = await setup({ messages, scope: PERSONAL });
    await act(async () => { await c.checkMail(); });
    expect(log.inbox).toEqual([]);
    expect(log.reads).toEqual([]);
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
