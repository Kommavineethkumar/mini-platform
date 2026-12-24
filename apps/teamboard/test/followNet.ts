// The Portal's conversations, in memory, for the messages Board sends to a task's followers (src/useFollows.tsx): an open channel
// is joined by its title, and a mention in it brings that person in and tells them once. `mini.messages` is the SDK's real one.
import { makeMessages, MiniApiError, type MiniMessages } from "@mini/sdk";
import { segments } from "@mini/sdk/conversations";
import type { Message } from "@mini/types";
import { fakeKv } from "../../../sdk/js/test/harness";

type Body = { title?: string; scope?: { kind: string; id: string }; body?: string; clientId?: string };

export function followNet() {
  const convs: { id: string; title: string; scope: Body["scope"]; members: Set<string>; head: number }[] = [];
  const bodies: string[] = [], inbox: { to: string; title: string }[] = [];
  const net = {
    convs, bodies, inbox, refuse: false, /** The Portal cannot be reached for a message. */ away: false,
    api(user: string): MiniMessages {
      const me = `user:${user}`;
      const request = async (method: string, path: string, raw?: unknown): Promise<unknown> => {
        const body = (raw ?? {}) as Body, p = path.split("?")[0] ?? "", base = "/api/v1/messages/conversations";
        const view = (c: (typeof convs)[number]) => ({ id: c.id, org: "org_1", kind: "channel", title: c.title, scope: { ...c.scope, workspaceId: "ws_1" }, open: true, members: [...c.members], createdBy: "x", createdAt: 1, head: c.head, lastAt: 1, mine: [{ address: me, readSeq: 0, unread: c.head }], unread: 0, names: {} });
        if (p === base && method === "GET") return { conversations: convs.filter((c) => c.members.has(me)).map(view) };
        if (p === base) {
          let c = convs.find((x) => x.title === body.title);
          if (!c) { c = { id: `cnv_${convs.length + 1}`, title: body.title ?? "", scope: body.scope, members: new Set(), head: 0 }; convs.push(c); }
          c.members.add(me);
          return { conversation: view(c) };
        }
        const c = convs.find((x) => p.startsWith(`${base}/${x.id}`));
        if (!c?.members.has(me)) throw new MiniApiError("forbidden", "You are not in this conversation.", 403, { code: "not_a_member" });
        if (!p.endsWith("/messages")) return p.endsWith("/read") ? { readSeq: c.head } : { conversation: view(c) };
        if (method === "GET") return { messages: [], more: false };
        if (net.away) throw new MiniApiError("upstream_error", "No connection.", 502);
        if (net.refuse) throw new MiniApiError("forbidden", "Refused.", 403, { code: "read_only" });
        const text = body.body ?? "", mentions = segments(text).flatMap((s) => ("mention" in s ? [s.mention] : []));
        bodies.push(text);
        for (const to of mentions) if (to !== me) { c.members.add(to); inbox.push({ to: to.slice(5), title: c.title }); }
        return { message: { id: `msg_${bodies.length}`, conversation: c.id, seq: ++c.head, from: me, body: text, mentions, hops: 0, at: bodies.length, clientId: body.clientId } as Message };
      };
      return makeMessages({ kv: fakeKv(), request, target: () => ({ account: "acct", org: "org_1", self: user }) } as unknown as Parameters<typeof makeMessages>[0]);
    },
  };
  return net;
}
