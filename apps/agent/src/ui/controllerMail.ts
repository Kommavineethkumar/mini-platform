// The Agent view's bot mail: the watcher that starts a bot when mail reaches its address (core/mail-watch.ts), fed by the
// host's `portal.message.created` and `portal.resync`, and the Mail view's state. Runs go through the view's platform,
// whose mail port lets `mail_send` answer; the worker has no route to the portal's messages. Each mail thread runs in its
// own chat (core/mail.ts `mailThreadChat`), never in the owner's chat with the bot.
import type { Mini } from "@mini/sdk";
import { deleteBotMail, listBotMail, mailThreadChat, mailThreadId, restoreBotMail, syncThreadSettings } from "../core/mail";
import { MailWatcher } from "../core/mail-watch";
import { loadEngine } from "../core/session";
import type { AgentStore } from "../core/store";
import type { AgentPlatform, Conversation, RunOptions } from "../core/types";
import type { BotMailPort } from "../platform/mail";
import type { MailBotView, UiState } from "./uiState";

export interface MailHost {
  readonly state: UiState;
  readonly disposed: boolean;
  mini: Mini;
  store: AgentStore;
  platform: AgentPlatform;
  port: BotMailPort;
  runOptions(id: string): RunOptions;
  set(patch: Partial<UiState>): void;
  reload(id: string): Promise<unknown>;
  announce(): void;
  log(message: string, e?: unknown): void;
}

export class ControllerMail {
  private readonly watcher: MailWatcher;
  private offs: (() => void)[] = [];
  private loading: Promise<void> | undefined;
  private again = false;
  /** How long new mail is left to the host's headless runs: only on a host that has the portal for them. */
  private defer = 0;

  constructor(private readonly h: MailHost) {
    const ctl = this;
    this.watcher = new MailWatcher({
      kv: h.platform.store,
      mailbox: h.port,
      bots: async () => {
        const ids = h.state.convs.filter((c) => c.bot).map((c) => c.id);
        return (await Promise.all(ids.map((id) => h.store.getConversation(id).catch(() => undefined)))).filter((c): c is Conversation => !!c?.bot);
      },
      address: (id) => h.port.address(id),
      busy: async (id) => !!h.state.sessions[id]?.running || ["running", "waiting"].includes((await h.store.getConversation(id).catch(() => undefined))?.lastStatus ?? ""),
      run: async (botId, prompt, trigger, onRun) => {
        const bot = await h.store.getConversation(botId);
        if (!bot?.bot) throw Object.assign(new Error("That bot no longer exists."), { code: "not_found" });
        const id = mailThreadId(botId, trigger.conversation);
        if (await h.store.getConversation(id).catch(() => undefined)) await h.store.withBotLock(id, () => h.store.modifyConversation(id, (c) => syncThreadSettings(bot, c)), true);
        else await h.store.saveConversation(mailThreadChat(bot, trigger, Date.now()));
        // Mode and model are the bot's. Nothing of the owner's open chat (its pins, plan, worktree, composer) or memory goes
        // with it; the rules are the thread chat's copy of the bot's.
        const { pinnedContext: _pins, activePlan: _plan, worktree: _tree, permissionRules: _rules, ...base } = h.runOptions(botId);
        const options: RunOptions = { ...base, interactionMode: "act", memory: false, rememberTasks: false, triggerSource: `mail:${trigger.messageId}`, mail: trigger, ...(trigger.hops ? { handoffDepth: trigger.hops } : {}) };
        const r = await (await loadEngine()).runTurn(h.platform, { text: prompt, conversationId: id, mustExist: true, options, onRun: (run) => onRun(run.id) });
        if (h.state.conv?.id === id && !h.disposed) await h.reload(id).catch(() => undefined);
        h.announce();
        return { runId: r.run.id, status: r.run.status };
      },
      // The host runs bots' mail headless as it arrives; this open view takes what the host has not after a while.
      get deferMs() { return ctl.defer; },
      log: (m, e) => h.log(m, e),
      changed: () => { if (h.state.mail) void this.load(); },
    });
  }

  start() {
    void Promise.resolve((this.h.mini as Partial<Mini>).hasCapability?.("portal.api")).then((yes) => { if (yes) this.defer = 30_000; }, () => undefined);
    const on = (type: string, f: (e: { data?: unknown }) => void) => {
      try { this.offs.push(this.h.mini.on(type, f as never)); } catch { /* outside Mini: no host events */ }
    };
    on("portal.message.created", (e) => this.watcher.onEvent(e?.data));
    on("portal.resync", () => void this.sync());
    // Another workspace has other bots, and their addresses are on another portal (a team's, or Mini's own in a personal one).
    const moved = () => { this.h.port.recheck(); void this.sync(); if (this.h.state.mail) void this.load(); };
    on("context", moved);
    // A grant the person allowed (or took back) in Library › Installed.
    on("apps.changed", moved);
    try { this.offs.push(this.h.mini.collab.onScope(moved)); } catch { /* no collab scope here */ }
    void this.sync();
  }

  /** The watcher reads addresses as it goes, so they are found out first. */
  private sync(): Promise<void> {
    return this.h.port.ready().then(() => this.watcher.sync());
  }

  stop() {
    this.watcher.stop();
    for (const off of this.offs.splice(0)) { try { off(); } catch { /* gone */ } }
  }

  /** Read every bot's mail records and unread count for the Mail view. One load at a time, and one more when asked meanwhile. */
  load(): Promise<void> {
    if (this.loading) { this.again = true; return this.loading; }
    this.loading = (async () => {
      try {
        do { this.again = false; await this.loadOnce(); } while (this.again && !this.h.disposed);
      } finally { this.loading = undefined; }
    })();
    return this.loading;
  }

  private async loadOnce() {
    const { h } = this;
    h.set({ mail: { bots: h.state.mail?.bots ?? [], loading: true } });
    await h.port.ready();
    const bots = h.state.convs.filter((c) => c.bot);
    const rows = await Promise.all(bots.map(async (b): Promise<MailBotView> => {
      const records = await listBotMail(h.platform.store, b.id).then((list) => list.reverse(), () => undefined);
      const before = h.port.status(b.id);
      const unread = "address" in before
        ? await h.port.inbox(before.address).then((items) => items.reduce((n, i) => n + (i.mine.find((m) => m.address === before.address)?.unread ?? 0), 0), () => 0)
        : 0;
      // The inbox is where a refused grant shows first.
      const st = h.port.status(b.id);
      return { id: b.id, title: b.title, records, unread, ...("address" in st ? { address: st.address } : { reason: st.reason }) };
    }));
    if (!h.disposed) h.set({ mail: { bots: rows, loading: false } });
  }

  /** The owner starts a mail that waits for them (the Mail page). */
  approve(botId: string, messageId: string) {
    return this.watcher.approve(botId, messageId).finally(() => void this.load());
  }

  /** The owner ignores a mail that waits for them. */
  decline(botId: string, messageId: string) {
    return this.watcher.decline(botId, messageId).finally(() => void this.load());
  }

  /** The owner deletes a mail that waits for them: it never starts the bot and leaves the Mail page; true when it was waiting. */
  remove(botId: string, messageId: string): Promise<boolean> {
    return deleteBotMail(this.h.platform.store, botId, messageId, Date.now()).then((r) => !!r).finally(() => void this.load());
  }

  /** Undo a delete: the mail waits for the owner again; true when it was still deleted. */
  restore(botId: string, messageId: string): Promise<boolean> {
    return restoreBotMail(this.h.platform.store, botId, messageId).then((r) => !!r).finally(() => void this.load());
  }

  /** Look for new mail now (the Mail view's refresh). */
  check(): Promise<void> {
    this.h.port.recheck();
    return this.sync().then(() => this.load());
  }
}
