// Bot mail through the SDK's `mini.messages` (capability `collab.messages`): the loop's `MailPort` and the watcher's
// `MailboxPort`. The owner is the signed-in portal user of the active team scope (`mini.collab.scope().self`), or in a
// personal workspace the person on the portal Mini keeps for itself (`mini.messages.me()`).
import type { Mini } from "@mini/sdk";
import type { BotAddress, ChatMessage, MailItem, Message } from "@mini/types";
import { botMailAddress, type MailOffReason, type MailScope } from "../core/mail";
import type { MailboxPort } from "../core/mail-watch";
import type { MailPort, MailSent } from "../core/types";

export interface BotMailPort extends MailPort, MailboxPort {
  /** The bot's address here, or why it has none. */
  status(botId: string): { address: BotAddress } | { reason: MailOffReason };
  /** Forget a refused grant and who the person is here, so the next call finds out again (a grant or the workspace may have changed). */
  recheck(): void;
  /** Settles once addresses are known: a personal workspace has to ask who the person is on Mini's own portal. */
  ready(): Promise<void>;
}

const DENIED = new Set(["capability_not_granted", "capability_not_declared"]);

export function createMailPort(mini: Mini): BotMailPort {
  let notGranted = false;
  const messages = () => {
    const m = (mini as Partial<Mini>).messages;
    if (!m) throw Object.assign(new Error("This Mini cannot reach team messages."), { code: "unavailable" });
    return m;
  };
  /** A refused grant is remembered, so every bot shows why it has no address instead of failing call by call. */
  const watch = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      const out = await call();
      notGranted = false;
      return out;
    } catch (e) {
      if (DENIED.has(String((e as { code?: unknown })?.code))) notGranted = true;
      throw e;
    }
  };
  const scope = (): MailScope | undefined => {
    try {
      return (mini as Partial<Mini>).collab?.scope();
    } catch {
      return undefined;
    }
  };
  const sent = (m: ChatMessage): MailSent => (m.pending ? { queued: true } : { queued: false, id: m.id, conversation: m.conversation, hops: m.hops });
  /** No team scope: a personal workspace, or the personal copy of a team one. */
  const local = () => { const s = scope(); return !s || s.kind === "personal" || !s.orgId; };
  /** The person on Mini's own portal, the owner of bots in a personal workspace. Unset in a personal copy, whose calls go to the team's. */
  let personalOwner: string | undefined;
  let asked: Promise<void> | undefined;
  const ready = (): Promise<void> => {
    if (!local() || !(mini as Partial<Mini>).messages) return Promise.resolve();
    if (!asked) {
      // An answer that comes back after a recheck is about the workspace before it, and is dropped.
      const mine: Promise<void> = watch(() => messages().me()).then(
        (me) => { if (asked === mine) personalOwner = me.personal ? me.self.id : undefined; },
        () => { if (asked === mine) { personalOwner = undefined; asked = undefined; } },
      );
      asked = mine;
    }
    return asked;
  };
  const status: BotMailPort["status"] = (botId) => {
    if (!(mini as Partial<Mini>).messages) return { reason: "unavailable" };
    const found = botMailAddress(scope(), botId, personalOwner);
    return notGranted && ("address" in found || local()) ? { reason: "not_granted" } : found;
  };
  /** One conversation handle for one call: the watcher and the tool keep no subscriptions open. */
  const withConversation = async <T>(id: string, f: (h: ReturnType<ReturnType<typeof messages>["open"]>) => Promise<T>): Promise<T> => {
    const h = messages().open(id);
    try { return await f(h); } finally { h.close(); }
  };
  return {
    status,
    recheck: () => { notGranted = false; personalOwner = undefined; asked = undefined; },
    ready,
    address: (botId) => { const s = status(botId); return "address" in s ? s.address : undefined; },
    send: (m) => watch(async () => sent(await messages().mail.send({ to: m.to, subject: m.subject, body: m.body, from: m.from }))),
    reply: (m) => watch(() => withConversation(m.conversation, async (h) => sent(await h.send({ body: m.body, replyTo: m.replyTo, from: m.from, ...(m.subject ? { subject: m.subject } : {}) })))),
    inbox: (as): Promise<MailItem[]> => watch(() => messages().mail.inbox({ as })),
    after: (conversation, since) => watch(() => withConversation(conversation, async (h) => (await h.history(since)).filter((m): m is Message => !m.pending))),
    markRead: (conversation, seq, as) => watch(() => withConversation(conversation, (h) => h.markRead({ seq, as }))),
  };
}
