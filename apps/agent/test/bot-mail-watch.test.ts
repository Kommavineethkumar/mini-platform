import { describe, expect, it } from "vitest";
import { parseAddress, type Address, type BotAddress, type MailItem, type Message } from "@mini/types";
import { MAIL_REPLIES_PER_HOUR, claimBotMail, listBotMail, mailReplyAllowed } from "../src/core/mail";
import { MAIL_CLAIM_GRACE_MS, MailWatcher, type MailboxPort } from "../src/core/mail-watch";
import { MemoryKv } from "../src/core/store";
import type { Conversation, MailTrigger, RunStatus } from "../src/core/types";

const addr = (bot: string) => parseAddress(`bot:u_owner/${bot}`) as BotAddress;

function message(o: Partial<Message> & { id: string; seq: number }): Message {
  return { conversation: "c1", from: "user:alice", body: "Please check the build.", mentions: [], hops: 0, at: 5, subject: "Build", ...o };
}

class FakeMailbox implements MailboxPort {
  read: { conversation: string; seq: number; as: string }[] = [];
  readSeq = 0;
  failMarkRead = false;
  constructor(public messages: Message[], private members: Address[] = ["user:alice", addr("bot")]) {}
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

function watcher(kv: MemoryKv, mailbox: FakeMailbox, o: { busy?: () => boolean; run?: (prompt: string, t: MailTrigger, onRun: (id: string) => void) => Promise<{ runId: string; status: RunStatus }> } = {}) {
  const runs: { prompt: string; trigger: MailTrigger }[] = [];
  const bot: Conversation = { id: "bot", bot: true, title: "Scout", createdAt: 1, updatedAt: 1, history: [], items: [] };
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
    expect(runs[0]!.prompt).toContain('<mail from="user:alice" message="m1" hops="2">');
    expect(runs[0]!.trigger).toMatchObject({ messageId: "m1", conversation: "c1", from: "user:alice", to: addr("bot"), hops: 2 });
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

  it("starts no run for a message at hop 7, and records why", async () => {
    const kv = new MemoryKv();
    const box = new FakeMailbox([message({ id: "m7", seq: 1, hops: 7, from: "bot:u_other/b2" })]);
    const { w, runs } = watcher(kv, box);
    await w.sync();
    w.stop();
    expect(runs).toHaveLength(0);
    expect(await listBotMail(kv, "bot")).toMatchObject([{ id: "m7", state: "skipped", reason: "hop_limit" }]);
    expect(box.read).toEqual([{ conversation: "c1", seq: 1, as: addr("bot") }]);
  });

  it("starts no run for a sender it already answered 10 times this hour", async () => {
    const kv = new MemoryKv();
    for (let i = 0; i < MAIL_REPLIES_PER_HOUR; i++) await mailReplyAllowed(kv, "bot", "user:alice", Date.now() - 1_000, { consume: true });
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
    await claimBotMail(kv, "bot", { id: "m1", conversation: "c1", seq: 1, from: "user:alice", hops: 0, at: 5 }, Date.now() - MAIL_CLAIM_GRACE_MS - 1);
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
