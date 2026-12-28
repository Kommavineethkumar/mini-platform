// The few Portal paths the team actions use, in memory: Asha (u_asha) is signed in, in project Launch of workspace Product.
import type { WorkerCtx } from "@mini/sdk/worker";

// biome-ignore lint/suspicious/noExplicitAny: bodies of several calls, read field by field
type Args = { account?: string; method: string; path: string; body?: any };
type Refusal = { status: number; code: string; message: string; reason?: string };
type Entry = { value: unknown; seq: number; by: string; at: number };
export interface Channel { /** Not said: the project. */ scope?: Record<string, string>; id: string; /** A channel when left out. */ kind?: "dm" | "mail"; /** What Asha has read of it. */ read?: number; /** What is pinned, as the Portal lists it. */ pins?: unknown[]; /** What is marked, as the Portal lists it. */ marks?: unknown[]; /** Members from outside the organisation. */ outside?: string[]; title: string; members: string[]; messages: Record<string, unknown>[] }
export type FakePortal = ReturnType<typeof fakePortal>;

const PEOPLE: Record<string, string> = { u_asha: "Asha", u_ben: "Ben", u_vic: "Vic", u_sam: "Sam", u_sam2: "Sam" };

export function fakePortal(init: { milestones?: unknown[]; /** Was added to the project alone. */ projectOnly?: string; /** A guest of the organisation, whom the workspace calls a member. */ guest?: string; /** As the Portal does: a conversation names its members and nobody else. */ namesOfMembers?: boolean; /** Tasks that are read one by one. */ tasks?: Record<string, { done?: boolean; comments: unknown[] }>; /** Tasks Asha gave a teammate, and her own. */ given?: unknown[]; mine?: unknown[]; /** Tasks that are with somebody else, by who. */ theirs?: Record<string, unknown[]>; shelf?: [string, unknown][]; items?: [string, unknown][]; /** What apps told of: the entry, who wrote it and when. */ activity?: [string, unknown, string, number][]; /** What people say of themselves, each by their own id, in the workspace. */ status?: [string, unknown][]; /** What people wrote about themselves, each by their own id. */ about?: [string, unknown][]; /** Asha's other workspaces. */ workspaces?: { id: string; name: string; role?: string }[]; /** The project's board, its change feed (with when the Portal started, and how many it dropped) and what was sent to Asha. */ board?: Record<string, unknown>; events?: Record<string, unknown>[]; epoch?: number; dropped?: number; notifications?: unknown[]; /** What the host answers to `peopleHere`. An error is one an older Mini gives. */ here?: { listeningSince: number | null; windows: unknown[] } | Error; /** What the host answers to `openItems`. */ open?: { known: boolean; items: unknown[] }; /** A Portal from before it could search messages, or one that did not look at all of them. */ oldPortal?: true; partial?: true; /** By a part of `"<METHOD> <path>"`. */ refuse?: Record<string, Refusal> }) {
  const room = (list: [string, unknown][] = []) => new Map<string, Entry>(list.map(([id, value], i) => [id, { value, seq: i + 1, by: "u_ben", at: 1 }]));
  const rooms: Record<string, Map<string, Entry>> = { shelf: room(init.shelf), items: room(init.items), people: room(), activity: new Map((init.activity ?? []).map(([id, value, by, at], i) => [id, { value, seq: i + 1, by, at }])), status: new Map((init.status ?? []).map(([who, value], i) => [`status:${who}`, { value, seq: i + 1, by: who, at: 1 }])), about: new Map((init.about ?? []).map(([who, value], i) => [`about-${who}`, { value, seq: i + 1, by: who, at: 1 }])) };
  const channels: Channel[] = [];
  const sent: Args[] = [], read: string[] = [];
  let seq = 100;
  const wire = (c: Channel) => ({ id: c.id, org: "o1", kind: c.kind ?? "channel", ...(c.kind === "dm" ? { scope: { kind: "org", id: "o1" } } : { title: c.title, open: true, scope: c.scope ?? { kind: "project", id: "p1", workspaceId: "w1" } }), createdBy: "user:u_ben", createdAt: 1, lastAt: 1, head: c.messages.length, members: c.members.map((m) => `user:${m}`), mine: c.members.includes("u_asha") ? [{ address: "user:u_asha", readSeq: c.read ?? 0, unread: c.messages.length - (c.read ?? 0) }] : [], origins: Object.fromEntries(c.members.map((m) => [`user:${m}`, c.outside?.includes(m) ? "local" : "org"])), names: Object.fromEntries(Object.entries(PEOPLE).filter(([id]) => !init.namesOfMembers || c.members.includes(id)).map(([id, n]) => [`user:${id}`, n])) });
  const channel = (title: string, members: string[]): Channel => { const c = { id: `c_${channels.length + 1}`, title, members, messages: [] }; channels.push(c); return c; };
  const say = (c: Channel, from: string, body: string, over: Record<string, unknown> = {}) => {
    const m = { id: `m_${c.id}_${c.messages.length + 1}`, conversation: c.id, seq: c.messages.length + 1, from: `user:${from}`, body, mentions: [], hops: 0, at: 1, ...over };
    c.messages.push(m);
    return m;
  };
  const answer = ({ method, path, body }: Args): { status: number; body: unknown } => {
    const ok = (b: unknown) => ({ status: 200, body: b });
    const no = (r: Refusal) => ({ status: r.status, body: { error: { code: r.code, message: r.message, detail: r.reason ? { code: r.reason } : {} } } });
    for (const [part, r] of Object.entries(init.refuse ?? {})) if (`${method} ${path}`.includes(part)) return no(r);
    if (path === "me") return ok({ user: { id: "u_asha", name: "Asha" }, orgs: [{ id: "o1", name: "Acme", role: "member", workspaces: [{ id: "w1", name: "Product", role: "member", projects: [{ id: "p1", name: "Launch", role: "member" }] }, ...(init.workspaces ?? [])] }] });
    if (path === "orgs/o1/tasks/given" && init.given) return ok({ tasks: init.given });
    const with_ = /^orgs\/o1\/tasks\?assignee=user%3A(\w+)$/.exec(path);
    if (with_) return ok({ tasks: init.theirs?.[with_[1]] ?? [] });
    if (path === "orgs/o1/tasks?assignee=me" && init.mine) return ok({ tasks: init.mine });
    const one = method === "GET" && /^tasks\/([^/]+)$/.exec(path), task = one && init.tasks?.[one[1]];
    if (task) return ok({ task: { id: one[1] }, standing: { done: task.done === true }, comments: task.comments });
    if (method === "POST" && /^tasks\/[^/]+\/comments$/.test(path)) return ok({ comments: [] });
    const q = /^orgs\/o1\/people\?.*\bq=([^&]*)/.exec(path);
    if (q) {
      const like = decodeURIComponent(q[1]).toLowerCase();
      return ok({ people: Object.entries(PEOPLE).map(([userId, name]) => ({ userId, name, email: `${userId.slice(2)}@acme.test` })).filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(like)) });
    }
    if (path.startsWith("orgs/o1/members?role=guest")) return ok({ members: init.guest ? [{ userId: init.guest, role: "guest" }] : [] });
    const team = /^(workspaces\/w1|projects\/p1)\/members$/.exec(path);
    if (team) return ok({ members: Object.entries(PEOPLE).filter(([id]) => (team[1] === "projects/p1" ? ["u_asha", "u_ben"].includes(id) : id !== init.projectOnly)).map(([userId, name]) => ({ userId, name, email: `${userId.slice(2)}@acme.test`, role: userId === "u_vic" ? "viewer" : "member" })) });
    if (path === "projects/p1/board") return ok({ board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }] }, tasks: [], people: Object.entries(PEOPLE).map(([id, name]) => ({ id, name })), ...init.board });
    if (path === "projects/p1/milestones") return ok({ milestones: init.milestones ?? [] });
    if (path === "orgs/o1/notifications") return ok({ notifications: init.notifications ?? [] });
    const f = /^orgs\/o1\/events\?since=(\d+)&limit=(\d+)$/.exec(path);
    if (f) {
      const gone = init.dropped ?? 0, all = (init.events ?? []).map((e, i) => ({ seq: gone + i + 1, scope: { kind: "project", projectId: "p1", workspaceId: "w1" }, ...e })), head = gone + all.length, from = Number(f[1]);
      if (from < gone) return ok({ events: [], cursor: head, epoch: init.epoch ?? 0, resync: true, hasMore: false });
      const next = all.filter((e) => e.seq > from), events = next.slice(0, Number(f[2]));
      return ok({ events, cursor: events.at(-1)?.seq ?? head, epoch: init.epoch ?? 0, resync: false, hasMore: next.length > events.length });
    }
    const r = /^orgs\/o1\/collab\/(?:project\/p1|workspace\/(w\d))\/(?:core|dev\.mini\.schedule)\/([\w-]+)(\/ops)?$/.exec(path);
    if (r) {
      // The rooms of another workspace go by its id: "status/w2". So does this one's `starters`, which its project has too.
      const name = r[1] && (r[1] !== "w1" || r[2] === "starters") ? `${r[2]}/${r[1]}` : r[2];
      rooms[name] ??= new Map();
      const entries = rooms[name];
      if (!r[3]) return ok({ head: seq, entries: Object.fromEntries(entries) });
      const applied: unknown[] = [], rejected: unknown[] = [];
      (body.ops as { op: string; id: string; value?: unknown; ifSeq?: number }[]).forEach((o, i) => {
        const now = entries.get(o.id);
        if (o.ifSeq !== undefined && o.ifSeq !== (now?.seq ?? 0)) { rejected.push({ i, code: "conflict", current: now ?? null }); return; }
        if (o.op === "del") entries.delete(o.id); else entries.set(o.id, { value: o.value, seq: ++seq, by: "u_asha", at: name === "picks" ? Date.now() : 1 });
        applied.push({ i, seq });
      });
      return ok({ applied, rejected });
    }
    if (path.startsWith("orgs/o1/conversations")) {
      const [at, query = ""] = path.slice("orgs/o1/conversations".length).split("?");
      if (!at && method === "GET") return ok({ conversations: channels.filter((c) => c.members.includes("u_asha")).map(wire) });
      if (!at) {
        if (body.kind === "dm") {
          const them = String(body.members[0]).slice(5), had = channels.find((x) => x.kind === "dm" && x.members.includes(them));
          return ok({ conversation: wire(had ?? Object.assign(channel("", ["u_asha", them]), { kind: "dm" as const })) });
        }
        const c = channels.find((x) => x.title === body.title) ?? channel(body.title, []);
        if (!c.members.includes("u_asha")) c.members.push("u_asha");
        return ok({ conversation: wire(c) });
      }
      if (at === "/search") {
        if (init.oldPortal) return no({ status: 404, code: "not_found", message: "Conversation not found." });
        const q = Object.fromEntries(query.split("&").map((x) => x.split("=").map(decodeURIComponent))) as Record<string, string>;
        const hits = channels.filter((c) => c.members.includes("u_asha")).flatMap((c) => c.messages.filter((m) => (!q.by || m.from === `user:${q.by}`) && q.q.toLowerCase().split(" ").every((w) => String(m.body).toLowerCase().includes(w))).map((m) => ({ conversation: c.id, title: c.title, id: m.id, seq: m.seq, from: m.from, at: m.at, text: m.body, ...(m.via ? { via: m.via } : {}) }))).sort((a, b) => Number(b.at) - Number(a.at));
        return ok({ org: "o1", matches: hits.slice(0, Number(q.limit)), names: Object.fromEntries(Object.entries(PEOPLE).map(([id, n]) => [`user:${id}`, n])), more: hits.length > Number(q.limit), partial: init.partial === true });
      }
      const [, id, what, message] = at.split("/");
      const c = channels.find((x) => x.id === id);
      if (!c) return no({ status: 404, code: "not_found", message: "There is no such conversation." });
      if (!c.members.includes("u_asha")) return no({ status: 403, code: "forbidden", message: "You are not in this conversation.", reason: "not_a_member" });
      if (what === "pins" && !init.oldPortal) return ok({ conversation: c.id, canPin: true, pins: c.pins ?? [] });
      if (what === "reactions" && !init.oldPortal) return ok({ conversation: c.id, canReact: true, reactions: c.marks ?? [] });
      if (what === "reactions" || what === "pins" || (message && init.oldPortal)) return no({ status: 404, code: "not_found", message: "Not found." });
      if (message) {
        const m = c.messages.find((x) => x.id === message);
        if (m?.from !== "user:u_asha") return no({ status: 403, code: "forbidden", message: "Only the person who wrote a message can change it." });
        Object.assign(m, method === "DELETE" ? { body: "This message was taken back.", removed: 2, edited: undefined } : { body: body.body, edited: 2 });
        return ok({ message: m });
      }
      if (what !== "messages") return ok({ conversation: wire(c) });
      if (method === "GET") {
        const q = Object.fromEntries(query.split("&").map((x) => x.split("="))) as { since?: string; limit?: string };
        const limit = Number(q.limit ?? 50);
        return ok({ messages: q.since === undefined ? c.messages.slice(-limit) : c.messages.filter((m) => (m.seq as number) > Number(q.since)).slice(0, limit) });
      }
      const twice = c.messages.find((m) => m.clientId === body.clientId);
      if (twice) return ok({ message: twice });
      for (const m of String(body.body).matchAll(/@\{user:([^}]+)\}/g)) if (PEOPLE[m[1]] && m[1] !== "u_vic" && !c.members.includes(m[1])) c.members.push(m[1]);
      return ok({ message: say(c, "u_asha", body.body, { clientId: body.clientId, ...(body.replyTo ? { replyTo: body.replyTo } : {}), ...(body.subject ? { subject: body.subject } : {}), ...(body.subject === "question" ? { at: Date.now() } : {}) }) });
    }
    return no({ status: 404, code: "not_found", message: `No ${path} here.` });
  };
  return {
    rooms, channels, channel, say, sent, read,
    ctx: (over: Partial<WorkerCtx> = {}): WorkerCtx => ({
      actor: { kind: "agent", appId: "dev.mini.agent" }, context: { account: "acc", org: "o1", workspace: "acc/w1", project: "p1" }, settings: {}, log: () => {},
      invoke: async () => { throw new Error("unused"); },
      cap: async (capability: string, op: string, args: Args) => {
        if (capability === "portal.api" && op === "peopleHere") { if (!init.here || init.here instanceof Error) throw init.here ?? new Error("portal.api has no operation peopleHere."); return init.here; }
        if (capability === "portal.api" && op === "openItems") return init.open ?? { known: false, items: [] };
        if (capability !== "portal.api" || op !== "request" || args.account !== "acc") throw new Error(`unexpected ${capability}/${op}`);
        if (args.method === "GET") read.push(args.path); else sent.push(args);
        return answer(args);
      },
      ...over,
    }) as unknown as WorkerCtx,
  };
}
