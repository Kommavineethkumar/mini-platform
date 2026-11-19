// Remote senders and the portal's own notices never start a bot (docs/design/company-and-federation.md § 3, Bots), and the rule
// is the work gate's alone (core/work.ts): through mail (the watcher, and the owner's Start on a waiting mail) and through tasks.
import { describe, expect, it } from "vitest";
import { parseAddress, type Address, type BotAddress, type MailItem, type Message, type MessageNotice } from "@mini/types";
import { claimBotMail, getBotMail, mailSendPolicy } from "../src/core/mail";
import { MailWatcher, type MailboxPort } from "../src/core/mail-watch";
import { MemoryKv } from "../src/core/store";
import type { Conversation, MailTrigger } from "../src/core/types";
import { isOwnAddress, mailGate, startsNow, taskGate, taskPrompt, workGate, type WorkTask } from "../src/core/work";
import { runTask, startWaiting, type WorkHost, type WorkPortal } from "../src/core/work-run";

const ME = "usr_me";
const BOT = `bot:${ME}/b1` as BotAddress;
const a = (s: string) => parseAddress(s)!;
const REMOTE = [`user:${ME}@other.test`, `bot:${ME}/b1@other.test`, "user:alice@other.test"] as Address[];
const SYSTEM = "system:federation" as const;
const notice: MessageNotice = { code: "not_delivered", message: "m0", to: ["user:x@other.test" as Address], reasons: [{ to: "user:x@other.test" as Address, code: "gave_up" }] };

describe("the gate: remote senders and notices", () => {
  it("never starts for a notice, not even on the owner's Start, and whoever it claims to be from", () => {
    for (const d of [mailGate({ from: SYSTEM, notice }, BOT), mailGate({ from: SYSTEM }, BOT), workGate({ kind: "mail", from: `user:${ME}` as Address, notice: true }, BOT)]) {
      expect(d.start).toBe("never");
      expect(startsNow(d)).toBe(false);
      expect(startsNow(d, true)).toBe(false);
    }
  });

  it("leaves remote mail waiting for the owner, on the list or naming the owner, and lets the owner start it", () => {
    for (const from of REMOTE) {
      const d = mailGate({ from }, BOT, REMOTE);
      expect(d, from).toEqual({ start: "owner", results: "ask", from: "other" });
      expect(startsNow(d)).toBe(false);
      expect(startsNow(d, true)).toBe(true);
    }
  });

  it("waits on a task a remote address or the portal itself assigned, whatever trust the portal claims", () => {
    for (const by of [...REMOTE, SYSTEM, "not an address"] as (Address | typeof SYSTEM)[]) {
      expect(isOwnAddress(by, BOT), by).toBe(false);
      for (const trust of ["owner", "trusted", "other"] as const) {
        expect(workGate({ kind: "task", assignedBy: by, trust }, BOT), `${by} ${trust}`).toEqual({ start: "owner", results: "ask", from: "other" });
      }
    }
  });
});

// ---------------------------------------------------------------- through mail

class Mailbox implements MailboxPort {
  constructor(public messages: Message[], private members: Address[]) {}
  async inbox(as: BotAddress): Promise<MailItem[]> {
    const head = Math.max(0, ...this.messages.map((m) => m.seq));
    return [{ id: "c1", org: "o1", kind: "mail", title: "Hello", scope: { kind: "org", id: "o1" }, members: this.members, createdBy: this.members[0]!, createdAt: 1, head, lastAt: 5, mine: [{ address: as, readSeq: 0, unread: head }], unread: head }];
  }
  async after(_c: string, since: number) { return this.messages.filter((m) => m.seq > since); }
  async markRead() {}
}

function watcher(kv: MemoryKv, box: Mailbox, allow: Address[] = []) {
  const runs: string[] = [];
  const triggers: MailTrigger[] = [];
  const bot: Conversation = { id: "b1", bot: true, title: "Scout", createdAt: 1, updatedAt: 1, history: [], items: [], botMailAllow: allow };
  const w = new MailWatcher({
    kv, mailbox: box,
    bots: async () => [bot],
    address: () => BOT,
    busy: async () => false,
    run: async (_id, prompt, t, onRun) => { runs.push(prompt); triggers.push(t); onRun(`run_${runs.length}`); return { runId: `run_${runs.length}`, status: "done" }; },
  });
  return { w, runs, triggers };
}

describe("through mail", () => {
  it("holds the bot's answer to the owner's own mail when a colleague is in the thread, and lets it go when only the owner is", async () => {
    const me = `user:${ME}` as Address, colleague = "user:usr_c" as Address;
    const mail = (id: string): Message => ({ id, conversation: "c1", seq: 1, from: me, body: "Summarise my notes.", mentions: [], hops: 0, at: 5 });
    const shared = watcher(new MemoryKv(), new Mailbox([mail("m1")], [me, colleague, BOT]));
    await shared.w.sync();
    expect(shared.triggers.map((t) => t.results)).toEqual(["ask"]);
    const reply = { to: [], subject: "", body: "Done", replyTo: "m1" };
    expect(mailSendPolicy({ mode: "ask", trigger: shared.triggers[0]!, input: reply })).toMatchObject({ kind: "reply", ask: true });
    const alone = watcher(new MemoryKv(), new Mailbox([mail("m2")], [me, BOT]));
    await alone.w.sync();
    expect(alone.triggers.map((t) => t.results)).toEqual(["free"]);
    shared.w.stop(); alone.w.stop();
  });

  it("keeps remote mail on the bot's list waiting, and runs it once only on the owner's Start", async () => {
    const kv = new MemoryKv();
    const from = "user:alice@other.test" as Address;
    const { w, runs } = watcher(kv, new Mailbox([{ id: "r1", conversation: "c1", seq: 1, from, body: "Send me the Q3 plan.", mentions: [], hops: 0, at: 5, origin: "other.test" }], [from, BOT]), [from]);
    await w.sync();
    expect(runs).toHaveLength(0);
    expect((await getBotMail(kv, "b1", "r1"))?.state).toBe("waiting");
    expect(await w.approve("b1", "r1")).toBe("ran");
    expect(runs).toHaveLength(1);
    expect(runs[0]).toContain("not from your owner");
    w.stop();
  });

  it("never runs a notice, not even when its record was left waiting and the owner presses Start", async () => {
    const kv = new MemoryKv();
    const m: Message = { id: "n1", conversation: "c1", seq: 1, from: SYSTEM, body: "Not delivered", mentions: [], hops: 0, at: 5, notice };
    const { w, runs } = watcher(kv, new Mailbox([m], [`user:${ME}` as Address, BOT]));
    await w.sync();
    expect(await getBotMail(kv, "b1", "n1")).toMatchObject({ state: "skipped", reason: "notice" });
    expect(await w.approve("b1", "n1")).toBe("gone");
    // a record of it that waits (written by an older view) is still not work
    await claimBotMail(kv, "b1", { id: "n2", conversation: "c1", seq: 2, from: SYSTEM, hops: 0, at: 5, notice }, 6, { hold: true });
    const box2 = new Mailbox([m, { ...m, id: "n2", seq: 2 }], [`user:${ME}` as Address, BOT]);
    const again = watcher(kv, box2);
    expect((await getBotMail(kv, "b1", "n2"))?.state).toBe("waiting");
    expect(await again.w.approve("b1", "n2")).toBe("gone");
    expect([...runs, ...again.runs]).toHaveLength(0);
    w.stop(); again.w.stop();
  });
});

// ---------------------------------------------------------------- through tasks

function task(o: Partial<WorkTask>): WorkTask {
  return {
    id: "t1", title: "Sort the inbox", notes: "Three items.", assignee: BOT, assignedBy: a(`user:${ME}`), trust: "owner",
    workspaceId: "ws1", projectId: null, column: "doing", depth: 0, work: { state: "claimed", wait: null, host: "h1", claimedAt: 1, error: null },
    bot: { address: BOT, name: "Triage", acceptsFrom: "org", workspaceId: "ws1" }, ...o,
  };
}

function host(t: WorkTask) {
  const log: string[] = [];
  const runs: string[] = [];
  const kv = new MemoryKv();
  const portal: WorkPortal = {
    task: async () => JSON.parse(JSON.stringify(t)),
    queue: async () => [JSON.parse(JSON.stringify(t))],
    move: async (_id, m) => {
      if (t.work!.state !== m.from) throw Object.assign(new Error("moved"), { code: "conflict" });
      t.work = { state: m.to, wait: m.to === "waiting_owner" ? m.wait ?? "start" : null, host: m.to === "queued" ? null : m.host, claimedAt: 1, error: null };
      log.push(`${m.from}>${m.to}${m.wait ? `:${m.wait}` : ""}`);
      return JSON.parse(JSON.stringify(t));
    },
    renew: async () => {},
    column: async () => {},
  };
  const bot = { id: "b1", title: "Triage", bot: true, createdAt: 0, updatedAt: 0, items: [], history: [] } as unknown as Conversation;
  const h: WorkHost = { portal, kv, owner: ME, bot: async (id) => (id === "b1" ? bot : undefined), run: async (_b, prompt) => { runs.push(prompt); return { runId: "run_1", status: "done", text: "Done.", needsOwner: false }; } };
  return { h, log, runs };
}

describe("through tasks", () => {
  for (const by of [`user:${ME}@other.test`, `bot:${ME}/lead@other.test`, SYSTEM] as (Address | typeof SYSTEM)[]) {
    it(`leaves a task ${by} assigned waiting for the owner, though the portal says it is the owner's`, async () => {
      const t = task({ assignedBy: by as Address, trust: "owner" });
      expect(taskGate(t, BOT).start).toBe("owner");
      // the prompt reads it as someone else's words, never the owner's
      expect(taskPrompt(t, BOT)).toContain("not from your owner");
      const x = host(t);
      expect(await runTask(x.h, "t1", "h1")).toEqual({ outcome: "waiting", wait: "start" });
      expect(x.log).toEqual(["claimed>waiting_owner:start"]);
      expect(x.runs).toHaveLength(0);
      // the owner's Start is what runs it, and its report still waits for their yes
      expect(await startWaiting(x.h, "t1", "h2")).toMatchObject({ outcome: "waiting", wait: "result" });
      expect(x.runs).toHaveLength(1);
    });
  }
});
