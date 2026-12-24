// Takes the voice messages the person left to their bots, oldest first, tries again later while a bot is busy, and keeps each
// answer beside its message. It runs in Voice's session view, which is always there. Every step is a compare-and-swap on the
// stored list, so two windows never hand over the same message twice.
import { changeMessage, GIVE_UP_MS, LOST_MS, MESSAGE_TEXT_MAX, MESSAGES_KEY, newMessageId, readMessages, RETRY_MS, updateMessages, type BoxStore, type VoiceMessage } from "../core/messages";
import type { CallWith } from "../core/call";

export interface MessengerDeps {
  store: BoxStore;
  now(): number;
  after(ms: number, fn: () => void): () => void;
  /** One turn with a chat (or a new chat of the main Agent); a refusal carries `reason: "chat_busy"` while it has a run going. */
  ask(prompt: string, conversationId: string, mustExist: boolean): Promise<{ status?: string; text?: string }>;
  notify(text: string): void;
}

/** Bots working on voice messages at the same time; the rest wait their turn. */
export const AT_ONCE = 3;
/** How long to wait after so many tries. */
const retryIn = (tries: number): number => RETRY_MS[tries - 1] ?? Math.max(...RETRY_MS);
const LOST = "Mini closed before the answer came. Look in Agent, or send it again.";

export class Messenger {
  /** Messages this view is waiting for an answer to, with the chat each went to. */
  private out = new Map<string, string>();
  private going = false;
  private again = false;
  private cancel: (() => void) | undefined;
  private stopped = false;

  constructor(private d: MessengerDeps) {}

  /** Keep one message for `to` and start on it. Resolves once it is stored, without waiting for the answer. */
  async leave(to: CallWith, text: string): Promise<void> {
    const m: VoiceMessage = { id: newMessageId(), botId: to.id, who: to.title, text: text.slice(0, MESSAGE_TEXT_MAX), at: this.d.now(), state: "waiting" };
    await updateMessages(this.d.store, (list) => [m, ...list]);
    void this.run();
  }

  /** Hand over what can go now. Safe to call at any time: one pass at a time, and one more when asked meanwhile. */
  async run(): Promise<void> {
    if (this.stopped) return;
    if (this.going) { this.again = true; return; }
    this.going = true;
    try {
      do { this.again = false; await this.pass(); } while (this.again && !this.stopped);
    } catch { this.later(retryIn(3)); } finally { this.going = false; }
  }

  stop() { this.stopped = true; this.cancel?.(); this.cancel = undefined; }

  private later(ms: number) {
    this.cancel?.();
    this.cancel = this.stopped ? undefined : this.d.after(Math.max(1000, ms), () => { this.cancel = undefined; void this.run(); });
  }

  private async pass(): Promise<void> {
    const { store } = this.d;
    const now = this.d.now();
    let soonest = Infinity;
    for (const m of readMessages(await store.get(MESSAGES_KEY)).reverse()) {
      if (this.stopped) return;
      if (m.state === "sending" && !this.out.has(m.id)) {
        // Begun by a view that has gone: whether its bot ran is not known, so it is never sent again without the person.
        const lost = (m.next ?? m.at) + LOST_MS;
        if (lost > now) soonest = Math.min(soonest, lost);
        else await changeMessage(store, m.id, (x) => x.state === "sending" && x.next === m.next, ({ next: _n, ...x }) => ({ ...x, state: "failed", why: LOST }));
      }
      if (m.state !== "waiting") continue;
      if (now - m.at > GIVE_UP_MS) {
        await changeMessage(store, m.id, (x) => x.state === "waiting", ({ next: _n, ...x }) => ({ ...x, state: "failed", why: `${x.who} was busy for a day, so this was not sent.` }));
      } else if ((m.next ?? 0) > now) {
        soonest = Math.min(soonest, m.next ?? now);
      } else if (this.out.size < AT_ONCE && !(m.botId && [...this.out.values()].includes(m.botId))) { // else: its turn comes when one of these is answered
        if (await changeMessage(store, m.id, (x) => x.state === "waiting", (x) => ({ ...x, state: "sending", next: now }))) void this.send(m);
      }
    }
    if (soonest !== Infinity) this.later(soonest - now);
  }

  private async send(m: VoiceMessage): Promise<void> {
    this.out.set(m.id, m.botId);
    // An answer that came late, after another window had given it up as lost, is still its answer.
    const settle = (change: (x: VoiceMessage) => VoiceMessage) =>
      changeMessage(this.d.store, m.id, (x) => x.state === "sending" || (x.state === "failed" && x.why === LOST), ({ next: _n, why: _w, ...x }) => change(x));
    try {
      const r = await this.d.ask(m.text, m.botId || `conv_${crypto.randomUUID()}`, !!m.botId);
      const reply = (r.text ?? "").trim().slice(0, MESSAGE_TEXT_MAX);
      if (r.status === "done") {
        await settle((x) => ({ ...x, state: "answered", ...(reply ? { reply } : {}) }));
        this.d.notify(`${m.who} answered your voice message.`);
      } else {
        await settle((x) => ({ ...x, state: "failed", why: r.status === "waiting" ? `${m.who} needs your approval first. Look in Agent.` : `${m.who} stopped before finishing. Look in Agent.` }));
        this.d.notify(r.status === "waiting" ? `${m.who} needs your approval for your voice message.` : `${m.who} could not finish your voice message.`);
      }
    } catch (e) {
      const { reason, code } = (e ?? {}) as { reason?: unknown; code?: unknown };
      await settle((x) => {
        if (reason === "chat_busy") {
          const tries = (x.tries ?? 0) + 1;
          return { ...x, state: "waiting", tries, next: this.d.now() + retryIn(tries) };
        }
        // The Agent carries on past the longest an ask may wait: the answer will come, only not here.
        return { ...x, state: "failed", why: code === "timeout" ? `${x.who} is still working on it. The answer will be in Agent.` : `${x.who} could not take it.` };
      }).catch(() => false);
    } finally {
      this.out.delete(m.id);
      void this.run();
    }
  }
}
