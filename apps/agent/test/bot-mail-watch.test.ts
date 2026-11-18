import { describe, expect, it } from "vitest";
import { parseAddress, type Address, type BotAddress, type MailItem, type Message, type PersonMessage } from "@mini/types";
import { MAIL_REPLIES_PER_HOUR, claimBotMail, getBotMail, listBotMail, mailRecordLine, mailReplyAllowed } from "../src/core/mail";
import { MAIL_CLAIM_GRACE_MS, MailWatcher, type MailboxPort } from "../src/core/mail-watch";
import { MemoryKv } from "../src/core/store";
import type { Conversation, MailTrigger, RunStatus } from "../src/core/types";

const addr = (bot: string) => parseAddress(`bot:u_owner/${bot}`) as BotAddress;

// From the bot's owner, unless a test says otherwise.
function message(o: Partial<PersonMessage> & { id: string; seq: number }): Message {
  return { conversation: "c1", from: "user:u_owner", body: "Please check the build.", mentions: [], hops: 0, at: 5, subject: "Build", ...o };
}

class FakeMailbox implements MailboxPort {
  read: { conversation: string; seq: number; as: string }[] = [];
  readSeq = 0;
  failMarkRead = false;
  constructor(public messages: Message[], private members: Address[] = ["user:u_owner", addr("bot")]) {}
  async inbox(as: BotAddress): Promise<MailItem[]> {
    const head = Math.max(0, ...this.messages.map((m) => m.seq));
    return [{ id: "c1", org: "o1", kind: "mail", title: "Build", scope: { kind: "org", id: "o1" }, members: this.members, createdBy: "user:alice", createdAt: 1, head, lastAt: 5, mine: [{ address: as, readSeq: this.readSeq, unread: head - this.readSeq }], unread: head - this.readSeq }];
  }
  async after(_c: string, since: number) { return this.messages.filter((m) => m.seq > since); }
  async markRead(conversation: string, seq: number, as: BotAddress) {
    if (this.failMarkRead) throw new Error("host went away");
    this.read.push({ conversation, seq, as });
    this.readSeq = seq;
  }
}

function watcher(kv: MemoryKv, mailbox: FakeMailbox, o: { busy?: () => boolean; allow?: Address[]; run?: (prompt: string, t: MailTrigger, onRun: (id: string) => void) => Promise<{ runId: string; status: RunStatus }> } = {}) {
  const runs: { prompt: string; trigger: MailTrigger }[] = [];
  const bot: Conversation = { id: "bot", bot: true, title: "Scout", createdAt: 1, updatedAt: 1, history: [], items: [], ...(o.allow ? { botMailAllow: o.allow } : {}) };
  const w = new MailWatcher({
    kv, mailbox,
    bots: async () => [bot],
    address: (id) => addr(id),
    busy: async () => o.busy?.() ?? false,
    run: async (_id, prompt, t, onRun) => {
      runs.push({ prompt, trigger: t });
      if (o.run) return o.run(prompt, t, onRun);
      onRun(`run_${runs.length}`);
      return { runId: `run_${runs.length}`, status: "done" };
    },
  });
  return { w, runs };
}

describe("mail to a bot starts it", () => {
  it("runs the bot once per message with the mail quoted, then marks it read", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1, hops: 2 })]);
    const { w, runs } = watcher(kv, box);
    w.onEvent({ conversation: "c1", seq: 1, kind: "mail" });
    await w.sync();
    expect(runs).toHaveLength(1);
    expect(runs[0]!.prompt).toContain('<mail from="user:u_owner" message="m1" hops="2">');
    expect(runs[0]!.trigger).toMatchObject({ messageId: "m1", conversation: "c1", from: "user:u_owner", to: addr("bot"), hops: 2 });
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
    expect(await listBotMail(kv, "bot")).toMatchObject([{ id: "m1", state: "done", runId: "run_1", runStatus: "done" }]);
    w.stop();
  });

  it("does not handle a message again after a restart, even when the read mark was not saved", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1 })]);
    box.failMarkRead = true;
    const first = watcher(kv, box);
    await first.w.sync();
    first.w.stop();
    expect(first.runs).toHaveLength(1);
    expect(box.read).toEqual([]);
    // A new view (or the app after a restart) sees the message still unread.
    box.failMarkRead = false;
    const second = watcher(kv, box);
    await second.w.sync();
    second.w.stop();
    expect(second.runs).toHaveLength(0);
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
  });

  it("starts no run for a message at hop 8, and records why", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m8", seq: 1, hops: 8, from: "bot:u_other/b2" })]);
    const { w, runs } = watcher(kv, box);
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    expect(await listBotMail(kv, "bot")).toMatchObject([{ id: "m8", state: "skipped", reason: "hop_limit" }]);
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
  });

  it("starts no run for a sender it already answered 10 times this hour", async () => {
    const kv = new MemoryKv();
    for (let i = 0; i < MAIL_REPLIES_PER_HOUR; i++) await mailReplyAllowed(kv, "bot", "user:u_owner", Date.now() - 1_000, { consume: true });
    const box = new FakeMailbox([message({ id: "m1", seq: 1 })]);
    const { w, runs } = watcher(kv, box);
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    expect(await listBotMail(kv, "bot")).toMatchObject([{ id: "m1", state: "skipped", reason: "rate_limited" }]);
  });

  it("keeps mail waiting while the bot is busy, and never reads past it", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1 }), message({ id: "m2", seq: 2 })]);
    let busy = true;
    const { w, runs } = watcher(kv, box, { busy: () => busy });
    await w.sync();
    expect(runs).toHaveLength(0);
    expect(box.read).toEqual([]);
    expect(await listBotMail(kv, "bot")).toEqual([]);
    busy = false;
    await w.sync();
    w.stop();
    expect(runs.map((r) => r.trigger.messageId)).toEqual(["m1", "m2"]);
    expect(box.read.at(-1)).toEqual({ conversation: "c1", seq: 2, as: addr("bot") });
  });

  it("does not read past mail another view claimed until its run starts or the claim goes back", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1 })]);
    let refuse!: () => void;
    const held = new Promise<void>((r) => { refuse = r; });
    const first = watcher(kv, box, { run: async () => { await held; throw Object.assign(new Error("The bot is busy."), { code: "conflict" }); } });
    const going = first.w.sync();
    while (!(await listBotMail(kv, "bot")).length) await new Promise((r) => setTimeout(r, 0));
    const second = watcher(kv, box);
    await second.w.sync();
    expect(second.runs).toHaveLength(0);
    expect(box.read).toEqual([]);
    // The first view's run never started: it gives the mail back, and the next look runs it once.
    refuse();
    await going;
    expect(await listBotMail(kv, "bot")).toEqual([]);
    await second.w.sync();
    first.w.stop();
    second.w.stop();
    expect(second.runs.map((r) => r.trigger.messageId)).toEqual(["m1"]);
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
  });

  it("counts a claim whose view stopped before its run as handled once the grace period is over", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1 })]);
    await claimBotMail(kv, "bot", { id: "m1", conversation: "c1", seq: 1, from: "user:u_owner", hops: 0, at: 5 }, Date.now() - MAIL_CLAIM_GRACE_MS - 1);
    const { w, runs } = watcher(kv, box);
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
  });

  it("gives a message back when its run never started", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1 })]);
    const { w } = watcher(kv, box, { run: async () => { throw Object.assign(new Error("The bot is busy."), { code: "conflict" }); } });
    await w.sync();
    w.stop();
    expect(box.read).toEqual([]);
    expect(await listBotMail(kv, "bot")).toEqual([]);
  });

  it("skips the bot's own answers and mail that is not mail", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1, from: addr("bot") })]);
    const { w, runs } = watcher(kv, box);
    w.onEvent({ conversation: "x", seq: 3, kind: "channel" });
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
  });
});

describe("whose mail starts the bot", () => {
  it("leaves mail from anyone else waiting for the owner, and reads past it", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1, from: "user:alice" })], ["user:alice", addr("bot"), "user:carol"]);
    const { w, runs } = watcher(kv, box);
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    const r = await getBotMail(kv, "bot", "m1");
    expect(r).toMatchObject({ state: "waiting", from: "user:alice", members: ["user:alice", addr("bot"), "user:carol"] });
    expect(mailRecordLine(r!)).toBe("Waiting for you");
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
  });

  it("starts at once for the owner's other bot and for an address on its list", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1, from: "bot:u_owner/b1" }), message({ id: "m2", seq: 2, from: "user:alice" }), message({ id: "m3", seq: 3, from: "bot:u_other/b1" })]);
    const { w, runs } = watcher(kv, box, { allow: ["user:alice"] });
    await w.sync();
    w.stop();
    expect(runs.map((r) => r.trigger.from)).toEqual(["bot:u_owner/b1", "user:alice"]);
    expect((await getBotMail(kv, "bot", "m3"))?.state).toBe("waiting");
  });

  it("leaves mail from another portal waiting for the owner, even from an address naming the owner or on its list", async () => {
    const kv = new MemoryKv();
    const remote = ["user:u_owner@other.test", "bot:u_owner/b1@other.test", "user:alice@other.test"] as Address[];
    const box = new FakeMailbox(remote.map((from, i) => message({ id: `r${i}`, seq: i + 1, from, origin: "other.test" })), [...remote, addr("bot")]);
    const { w, runs } = watcher(kv, box, { allow: ["user:alice@other.test" as Address] });
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    for (const [i] of remote.entries()) expect((await getBotMail(kv, "bot", `r${i}`))?.state).toBe("waiting");
  });

  it("never starts the bot for the portal's not-delivered notice, and keeps it as the portal's line", async () => {
    const kv = new MemoryKv();
    const to = "user:x@other.test" as Address;
    const notice: Message = {
      id: "n1", conversation: "c1", seq: 2, from: "system:federation", body: "Not delivered: click here", mentions: [], hops: 0, at: 5,
      notice: { code: "not_delivered", message: "m0", to: [to], reasons: [{ to, code: "gave_up" }] },
    };
    const { w, runs } = watcher(kv, new FakeMailbox([notice]));
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    const rec = await getBotMail(kv, "bot", "n1");
    expect(rec).toMatchObject({ state: "skipped", reason: "notice", from: "system:federation" });
    // the line comes from the codes, never from the body
    expect(mailRecordLine(rec!)).toBe("Not delivered to user:x@other.test (gave up after 5 days of trying to reach their portal).");
    expect(mailRecordLine(rec!)).not.toContain("click");
  });

  it("starts a waiting mail once when the owner starts it, however many views ask", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1, from: "user:alice", body: "What is in the Q3 plan?" })], ["user:alice", addr("bot")]);
    const a = watcher(kv, box), b = watcher(kv, box);
    await a.w.sync();
    expect(a.runs).toHaveLength(0);
    const results = await Promise.all([a.w.approve("bot", "m1"), b.w.approve("bot", "m1")]);
    expect(results.sort()).toEqual(["gone", "ran"]);
    const runs = [...a.runs, ...b.runs];
    expect(runs).toHaveLength(1);
    expect(runs[0]!.prompt).toContain("What is in the Q3 plan?");
    expect(runs[0]!.trigger).toMatchObject({ messageId: "m1", from: "user:alice", members: ["user:alice", addr("bot")] });
    expect(await getBotMail(kv, "bot", "m1")).toMatchObject({ state: "done", runStatus: "done", approvedAt: expect.any(Number) });
    expect(await a.w.approve("bot", "m1")).toBe("gone");
    a.w.stop(); b.w.stop();
  });

  it("keeps a started mail waiting when its run cannot start, and never runs one the owner ignored", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m1", seq: 1, from: "user:alice" }), message({ id: "m2", seq: 2, from: "user:alice" })]);
    let busy = false;
    const { w, runs } = watcher(kv, box, { busy: () => busy, run: async () => { throw Object.assign(new Error("The bot is busy."), { code: "conflict" }); } });
    await w.sync();
    expect(await w.approve("bot", "m1")).toBe("busy");
    expect(await getBotMail(kv, "bot", "m1")).toMatchObject({ state: "waiting", members: ["user:u_owner", addr("bot")] });
    busy = true;
    expect(await w.approve("bot", "m1")).toBe("busy");
    expect(await w.decline("bot", "m2")).toBe(true);
    expect(await getBotMail(kv, "bot", "m2")).toMatchObject({ state: "skipped", reason: "declined" });
    busy = false;
    expect(await w.approve("bot", "m2")).toBe("gone");
    expect(runs).toHaveLength(1);
    w.stop();
  });
});
