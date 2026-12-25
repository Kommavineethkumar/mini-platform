// A team's messages as the portal keeps them, as far as a notice needs them: open channels per place, mentions that reach an inbox,
// and a read mark that moves for whoever sends or reads.
import type { MiniMessages } from "@mini/sdk";
import type { Address, Conversation } from "@mini/types";

interface Message { id: string; conversation: string; seq: number; from: Address; body: string; mentions: Address[]; at: number; hops: number }
interface Channel { id: string; title: string; scope: { kind: string; id: string }; read: Map<Address, number>; messages: Message[] }

export function teamMessages() {
  const channels: Channel[] = [], told: { to: Address; m: Message; read: boolean }[] = [], state = { up: true, clock: 0, sent: 0, asked: 0 };
  const find = (id: string) => { const c = channels.find((x) => x.id === id); if (!c) throw new Error("not found"); return c; };
  const readTo = (c: Channel, who: Address, seq: number) => {
    c.read.set(who, Math.max(c.read.get(who) ?? 0, seq));
    for (const t of told) if (t.to === who && t.m.conversation === c.id && t.m.seq <= seq) t.read = true;
  };
  const up = () => { state.asked++; if (!state.up) throw new Error("no answer"); };
  const seen = (c: Channel, who: Address): Conversation => {
    const head = c.messages.length, readSeq = c.read.get(who) ?? 0;
    return { id: c.id, org: "org_1", kind: "channel", title: c.title, scope: c.scope, members: [...c.read.keys()], createdBy: "u", createdAt: 0, head, lastAt: 0, open: true, mine: c.read.has(who) ? [{ address: who, readSeq, unread: head - readSeq }] : [], unread: head - readSeq } as Conversation;
  };
  return {
    state, channels,
    /** What a person's inbox shows as unread. */
    inbox: (who: Address) => told.filter((t) => t.to === who && !t.read).map((t) => `${t.m.from} in ${find(t.m.conversation).title}: ${t.m.body}`),
    /** Everything that was ever written, with the names of the channels. */
    everything: () => JSON.stringify(channels.map((c) => [c.title, c.messages.map((m) => m.body)])),
    as(me: Address): MiniMessages {
      const api = {
        at: () => api,
        conversations: async () => { up(); return channels.filter((c) => c.read.has(me)).map((c) => seen(c, me)); },
        create: async (o: { title: string; scope: { kind: string; id: string }; from: Address }) => {
          up();
          let c = channels.find((x) => x.title === o.title && x.scope.kind === o.scope.kind && x.scope.id === o.scope.id);
          if (!c) channels.push(c = { id: `cnv_${channels.length + 1}`, title: o.title, scope: o.scope, read: new Map(), messages: [] });
          if (!c.read.has(o.from)) c.read.set(o.from, 0);
          return seen(c, me);
        },
        open: (id: string) => ({
          id, close() {},
          history: async (since = 0, limit = 200) => { up(); return find(id).messages.filter((m) => m.seq > since).slice(0, limit); },
          markRead: async (o: { seq?: number } = {}) => { up(); readTo(find(id), me, o.seq ?? find(id).messages.length); },
          send: async ({ body, from }: { body: string; from: Address }) => {
            up();
            const c = find(id), mentions = [...body.matchAll(/@\{(user:[^}]+)\}/g)].map((x) => x[1] as Address), m: Message = { id: `m${++state.sent}`, conversation: id, seq: c.messages.length + 1, from, body, mentions, at: state.clock || Date.now(), hops: 0 };
            c.messages.push(m);
            for (const to of mentions) { if (!c.read.has(to)) c.read.set(to, 0); if (to !== from) told.push({ to, m, read: false }); }
            readTo(c, from, m.seq);
            return m;
          },
        }),
      };
      return api as unknown as MiniMessages;
    },
  };
}
