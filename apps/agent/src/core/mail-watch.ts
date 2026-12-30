// Mail to a bot starts that bot: each bot's unread mail is read in order and each message is given to one run, exactly once
// across views, the host's headless runs and restarts (`claimBotMail`). The host reads it with no window open (its router runs
// this in the Agent's worker); an open view is the fallback, and leaves new mail to the host for a while (`deferMs`). Whose mail
// starts the bot is the work gate's (core/work.ts); anyone else's waits on the Mail page until the owner starts it (`approve`)
// or ignores it (`decline`). A bot's read mark moves only over messages that are settled, so mail that has to wait (the bot is
// busy, over its runs per hour, its circuit open) is never skipped.
import type { Address, BotAddress, MailItem, Message, PersonMessage } from "@mini/types";
import { checkBotRateLimit } from "./bot-engine";
import { MAIL_REPLY_MAX_HOPS, backToWaiting, claimBotMail, declineBotMail, getBotMail, mailPrompt, mailReplyAllowed, releaseBotMail, takeWaitingMail, updateBotMail, type BotMailRecord } from "./mail";
import type { Conversation, KvStore, MailTrigger, RunStatus } from "./types";
import { isMailWork, mailGate, resolveRules, startsNow, threadResults } from "./work";

/** The mailbox side of `mini.messages`, as a bot. */
export interface MailboxPort {
  inbox(as: BotAddress): Promise<MailItem[]>;
  /** Stored messages of a conversation after `since`, oldest first. */
  after(conversation: string, since: number): Promise<Message[]>;
  markRead(conversation: string, seq: number, as: BotAddress): Promise<void>;
}

export interface MailWatchHost {
  kv: KvStore;
  mailbox: MailboxPort;
  /** The bots of this workspace, as stored. */
  bots(): Promise<Conversation[]>;
  address(botId: string): BotAddress | undefined;
  /** A run of the bot is going (here or in another view): its mail waits. */
  busy(botId: string): Promise<boolean>;
  /** One run of the bot for this mail (in the thread's own chat), resolved when it ends. `onRun` is called once the run exists. */
  run(botId: string, prompt: string, trigger: MailTrigger, onRun: (runId: string) => void): Promise<{ runId: string; status: RunStatus }>;
  now?(): number;
  /** Leave mail younger than this to someone else (the host's headless runs): the view's watcher is the fallback. */
  deferMs?: number;
  log?(message: string, e?: unknown): void;
  /** Something the Mail view shows changed. */
  changed?(): void;
}

const RETRY_MS = 60_000;
const MAX_RETRY_MS = 10 * 60_000;
/** How long a claim may wait for its run to start before it counts as handled (its view stopped in between). */
export const MAIL_CLAIM_GRACE_MS = 2 * 60_000;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Whether another view may read past this message. A claim whose run has not started may still be given back (the bot
 * was busy, over its runs per hour), so it waits; after the grace period its view is taken to have stopped, and the
 * message counts as handled: at most once, never twice.
 */
function settled(r: BotMailRecord, now: number): boolean {
  return r.state !== "handling" || !!r.runId || now - r.handledAt >= MAIL_CLAIM_GRACE_MS;
}

export class MailWatcher {
  private running: Promise<void> | undefined;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  private stopped = false;

  constructor(private readonly h: MailWatchHost) {}

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** A host event: only mail can be for a bot. */
  onEvent(data: unknown) {
    const kind = data && typeof data === "object" ? (data as { kind?: unknown }).kind : undefined;
    if (kind !== undefined && kind !== "mail") return;
    void this.sync();
  }

  /** Look at every bot's unread mail. One look at a time; one more when asked meanwhile. */
  sync(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          const waiting = await this.once();
          clearTimeout(this.timer);
          if (waiting && !this.stopped) {
            this.timer = setTimeout(() => void this.sync(), Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** this.retries++));
          } else this.retries = 0;
        } while (this.again && !this.stopped);
      } finally { this.running = undefined; }
    })();
    return this.running;
  }

  /** Resolves whether any mail had to wait. */
  private async once(): Promise<boolean> {
    let waiting = false;
    const bots = await this.h.bots().catch((e) => { waiting = true; this.h.log?.("could not list bots for mail", e); return [] as Conversation[]; });
    const active: { bot: Conversation; address: BotAddress }[] = [];
    for (const bot of bots) {
      const address = this.h.address(bot.id);
      if (address) active.push({ bot, address });
    }
    const CONCURRENCY = 4;
    for (let i = 0; i < active.length && !this.stopped; i += CONCURRENCY) {
      await Promise.all(active.slice(i, i + CONCURRENCY).map(async ({ bot, address }) => {
        if (this.stopped) return;
        try {
          if (await this.syncBot(bot, address)) waiting = true;
        } catch (e) {
          waiting = true;
          this.h.log?.(`could not read ${bot.title}'s mail`, e);
        }
      }));
    }
    return waiting;
  }

  private async syncBot(bot: Conversation, address: BotAddress): Promise<boolean> {
    let waiting = false;
    for (const item of await this.h.mailbox.inbox(address)) {
      if (item.kind !== "mail") continue;
      const mine = item.mine.find((r) => r.address === address);
      if (!mine || item.head <= mine.readSeq) continue;
      const messages = (await this.h.mailbox.after(item.id, mine.readSeq)).filter((m) => m.seq > mine.readSeq).sort((a, b) => a.seq - b.seq);
      let readTo = mine.readSeq;
      for (const m of messages) {
        if (this.stopped) break;
        if ((await this.handle(bot, address, item, m)) === "wait") { waiting = true; break; }
        readTo = m.seq;
      }
      if (readTo > mine.readSeq) await this.h.mailbox.markRead(item.id, readTo, address).catch((e) => this.h.log?.("could not mark mail read", e));
    }
    return waiting;
  }

  /** `done` when the message is settled (handled now or before, skipped, or left for the owner), `wait` when it must be looked at again. */
  private async handle(bot: Conversation, address: BotAddress, item: MailItem, m: Message): Promise<"done" | "wait"> {
    const { kv } = this.h;
    const now = this.h.now?.() ?? Date.now();
    // The portal's "not delivered" notice is not work (the gate's `never`): the owner sees it on the Mail page as a line from
    // the portal, and nothing runs on it.
    if (!isMailWork(m)) {
      const at = { id: m.id, conversation: item.id, seq: m.seq, from: m.from, hops: m.hops, at: m.at, ...(m.notice ? { notice: m.notice } : {}) };
      if (!(await getBotMail(kv, bot.id, m.id))) await claimBotMail(kv, bot.id, at, now, { skip: "notice" });
      this.h.changed?.();
      return "done";
    }
    // Its own mail: nothing to answer.
    if (m.from === address) return "done";
    // Handled before, by this view or another, also before a restart.
    const seen = await getBotMail(kv, bot.id, m.id);
    if (seen) return settled(seen, now) ? "done" : "wait";
    if (this.h.deferMs && now - m.at < this.h.deferMs) return "wait";
    const subject = m.subject ?? item.title;
    const members = item.members as Address[];
    const origins = item.origins;
    const base = { id: m.id, conversation: item.id, seq: m.seq, from: m.from, hops: m.hops, at: m.at, ...(subject ? { subject } : {}) };
    // No answer could go out (the cap), or none may (this sender had its answers for the hour): no run is started for it.
    const skip = m.hops >= MAIL_REPLY_MAX_HOPS ? "hop_limit" as const : !(await mailReplyAllowed(kv, bot.id, m.from, now)).allowed ? "rate_limited" as const : undefined;
    if (skip) {
      await claimBotMail(kv, bot.id, base, now, { skip });
      this.h.changed?.();
      return "done";
    }
    // The bot's rules decide: mail it never takes is skipped; someone else's mail would have the bot read its owner's data for
    // them, so unless its rules start it, the owner decides.
    const gate = mailGate(m, address, bot.botMailAllow, resolveRules(bot));
    if (gate.start === "never") {
      await claimBotMail(kv, bot.id, base, now, { skip: "not_accepted" });
      this.h.changed?.();
      return "done";
    }
    if (!startsNow(gate)) {
      await claimBotMail(kv, bot.id, { ...base, members, ...(origins ? { origins } : {}) }, now, { hold: true });
      this.h.changed?.();
      return "done";
    }
    if (bot.botHealth?.circuitOpen || (await this.h.busy(bot.id))) return "wait";
    const claim = await claimBotMail(kv, bot.id, base, now);
    if (!claim.claimed) return settled(claim.record, now) ? "done" : "wait";
    // a limit that could not be read or counted gives the claim back too: one left behind would pass for a mail handled
    const room = await checkBotRateLimit(kv, bot, now, { consume: true }).catch(async (e) => { await releaseBotMail(kv, bot.id, m.id); throw e; });
    if (!room.allowed) {
      await releaseBotMail(kv, bot.id, m.id);
      return "wait";
    }
    if (await this.start(bot, address, m, { conversation: item.id, members, ...(origins ? { origins } : {}), ...(subject ? { subject } : {}) })) return "done";
    await releaseBotMail(kv, bot.id, m.id);
    this.h.changed?.();
    return "wait";
  }

  /**
   * The owner starts a mail that waits for them: `ran` once its run ran (however it ended), `busy` when it could not start
   * now (it waits again), `gone` when there is nothing to start (handled or ignored meanwhile, by this view or another).
   */
  async approve(botId: string, messageId: string): Promise<"ran" | "busy" | "gone"> {
    const { kv } = this.h;
    const now = this.h.now?.() ?? Date.now();
    const bot = (await this.h.bots()).find((b) => b.id === botId);
    const address = bot ? this.h.address(bot.id) : undefined;
    const rec = bot ? await getBotMail(kv, bot.id, messageId) : undefined;
    if (!bot || !address || rec?.state !== "waiting") return "gone";
    if (bot.botHealth?.circuitOpen || (await this.h.busy(bot.id))) return "busy";
    const m = (await this.h.mailbox.after(rec.conversation, Math.max(0, rec.seq - 1))).find((x) => x.id === messageId);
    // Not even its owner starts a bot on what is not work: the record says what the message was when it came.
    if (!m || !isMailWork(m) || !startsNow(mailGate(m, address, bot.botMailAllow, resolveRules(bot)), true)) return "gone";
    const members = rec.members ?? [m.from, address];
    if (!(await takeWaitingMail(kv, bot.id, messageId, now))) return "gone";
    const again = async () => { await backToWaiting(kv, bot.id, messageId, members); this.h.changed?.(); return "busy" as const; };
    const room = await checkBotRateLimit(kv, bot, now, { consume: true }).catch(async (e) => { await again(); throw e; });
    if (!room.allowed) return again();
    return (await this.start(bot, address, m, { conversation: rec.conversation, members, ...(rec.origins ? { origins: rec.origins } : {}), ...(rec.subject ? { subject: rec.subject } : {}) })) ? "ran" : again();
  }

  /** The owner ignores a mail that waits for them: it never starts the bot. */
  async decline(botId: string, messageId: string): Promise<boolean> {
    const r = await declineBotMail(this.h.kv, botId, messageId, this.h.now?.() ?? Date.now());
    this.h.changed?.();
    return !!r;
  }

  /** Run the bot on one claimed mail: false when the run never started (the caller gives the claim back), else true. */
  private async start(bot: Conversation, address: BotAddress, m: PersonMessage, thread: { conversation: string; members: Address[]; origins?: Partial<Record<Address, string>>; subject?: string }): Promise<boolean> {
    const { kv } = this.h;
    this.h.changed?.();
    const results = threadResults(m, thread.members, address, bot.botMailAllow, resolveRules(bot), thread.origins);
    const trigger: MailTrigger = { messageId: m.id, conversation: thread.conversation, from: m.from, to: address, hops: m.hops, members: thread.members, results, ...(thread.subject ? { subject: thread.subject } : {}) };
    let runId: string | undefined;
    try {
      const r = await this.h.run(bot.id, mailPrompt({ ...m, ...(thread.subject ? { subject: thread.subject } : {}) }, address), trigger, (id) => {
        runId = id;
        void updateBotMail(kv, bot.id, m.id, (x) => ({ ...x, runId: id })).then(() => this.h.changed?.(), () => undefined);
      });
      await updateBotMail(kv, bot.id, m.id, (x) => ({ ...x, state: "done", runId: r.runId, runStatus: r.status }));
    } catch (e) {
      // Never started (the bot's claim was taken meanwhile): the message waits. Started: it was handled, however it ended.
      if (!runId) return false;
      await updateBotMail(kv, bot.id, m.id, (x) => ({ ...x, state: "done", runId, runStatus: "error", error: errText(e).slice(0, 500) })).catch(() => undefined);
    } finally {
      this.h.changed?.();
    }
    return true;
  }
}
