// The portal's conversations, in memory, for tests of the notices Notes sends (src/notices/): open channels joined by title, writers only, and the rule
// that matters here: a mention in an open channel's message brings in a person who can see the scope, and tells them once.
// `mini.messages` itself is the SDK's real one.
import { makeMessages, MiniApiError, type MiniMessages } from "@mini/sdk";
import type { CollabRole, Message } from "@mini/types";
import { segments } from "@mini/sdk/conversations";
import { fakeKv } from "../../../sdk/js/test/harness";

type Conv = { id: string; title: string; scope: { kind: string; id: string }; members: Set<string>; head: number; read: Map<string, number> };
type Body = { title?: string; scope?: Conv["scope"]; from?: string; as?: string; seq?: number; body?: string; clientId?: string };

/** `sees` are the people who can see the notes. */
export function noticeNet(sees: readonly string[]) {
  const convs: Conv[] = [], messages: Message[] = [];
  const inbox: { to: string; conversation: string; message: string; title: string }[] = [];
  const refusals: MiniApiError[] = [];
  const view = (c: Conv, me: string) => ({
    id: c.id, org: "org_1", kind: "channel", title: c.title, scope: c.scope, open: true, members: [...c.members], createdBy: "x", createdAt: 1, head: c.head, lastAt: 1,
    mine: [{ address: me, readSeq: c.read.get(me) ?? 0, unread: c.head - (c.read.get(me) ?? 0) }], unread: 0, names: {},
  });
  return {
    convs, messages, inbox, up: { portal: true },
    /** Refuse the next message, or the ones after it too. */
    refuse(...codes: { status: number; code: string }[]) { for (const c of codes) refusals.push(new MiniApiError("forbidden", "Refused.", c.status, { code: c.code })); },
    bodies: () => messages.map((m) => m.body),
    channel(title: string, members: string[]) {
      const c: Conv = { id: `cnv_${convs.length + 1}`, title, scope: { kind: "workspace", id: "ws_1" }, members: new Set(members.map((m) => `user:${m}`)), head: 0, read: new Map() };
      convs.push(c);
      return c;
    },
    /** `mini.messages` on one person's device. */
    api(this: { up: { portal: boolean }; channel(title: string, members: string[]): Conv }, user: string, role: CollabRole = "member"): MiniMessages {
      const me = `user:${user}`;
      const request = async (method: string, path: string, raw?: unknown): Promise<unknown> => {
        if (!this.up.portal) throw new MiniApiError("network_error", "The portal cannot be reached.");
        const body = (raw ?? {}) as Body, p = path.split("?")[0] ?? "";
        const base = "/api/v1/messages/conversations";
        if (p === base && method === "GET") return { conversations: convs.filter((c) => c.members.has(me)).map((c) => view(c, me)) };
        if (p === base) {
          if (role === "viewer" || role === "guest") throw new MiniApiError("forbidden", "Read only.", 403, { code: "read_only" });
          const c = convs.find((x) => x.title === body.title) ?? this.channel(body.title ?? "", []);
          c.members.add(me);
          return { conversation: view(c, me) };
        }
        const [, id, rest = "", sent] = /^\/api\/v1\/messages\/conversations\/([^/]+)(?:\/(messages\/receipts|messages|read)(?:\/(.+))?)?$/.exec(p) ?? [];
        const c = convs.find((x) => x.id === id);
        if (!c?.members.has(me)) throw new MiniApiError("forbidden", "You are not in this conversation.", 403, { code: "not_a_member" });
        if (!rest) return { conversation: view(c, me) };
        if (rest === "read") { c.read.set(me, body.seq ?? 0); return { readSeq: body.seq }; }
        const own = (clientId: string | undefined) => messages.find((m) => m.conversation === c.id && m.from === me && m.clientId === clientId);
        if (rest === "messages/receipts") {
          const m = own(sent);
          if (!m) throw new MiniApiError("not_found", "No receipt.", 404);
          return { receipt: { messageId: m.id, conversationId: c.id, clientId: m.clientId, from: me, seq: m.seq, at: m.at } };
        }
        if (method === "GET") return { messages: messages.filter((m) => m.conversation === c.id), more: false };
        const no = refusals.shift();
        if (no) throw no;
        const again = own(body.clientId);
        if (again) {
          if (again.body !== body.body) throw new MiniApiError("conflict", "Already used.", 409, { code: "client_id_reused" });
          return { message: again };
        }
        const mentions = segments(body.body ?? "").flatMap((s) => ("mention" in s ? [s.mention] : []));
        const m = { id: `msg_${messages.length + 1}`, conversation: c.id, seq: ++c.head, from: me, body: body.body ?? "", mentions, hops: 0, at: messages.length + 1, clientId: body.clientId } as Message;
        messages.push(m);
        for (const to of mentions) if (to !== me && sees.includes(to.slice(5))) { c.members.add(to); inbox.push({ to: to.slice(5), conversation: c.id, message: m.id, title: c.title }); }
        return { message: m };
      };
      return makeMessages({
        kv: fakeKv() as unknown as Parameters<typeof makeMessages>[0]["kv"], request: request as Parameters<typeof makeMessages>[0]["request"],
        target: () => ({ account: "acc_1", org: "org_1", self: user }),
      } as Parameters<typeof makeMessages>[0]);
    },
  };
}
