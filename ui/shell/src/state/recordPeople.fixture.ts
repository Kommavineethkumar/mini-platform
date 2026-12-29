// A small stand-in for the Portal with the people of one workspace, for the tests of what they say, ask and answer about a record of a
// made app. Each person has an account in this one window; `deliver` gives what happened to one person's Mini, as the feed does: theirs
// is marked `mine`, and goes through the ear every window has (recordLinksOpen.ts, loaded late: the tests put this in the place of the
// client it imports).
import { vi } from "vitest";

interface Entry { value: unknown; seq: number; by: string; at: number }
interface Past { id: string; seq: number; kind: string; by: string; began: number; at: number; before: unknown; after: unknown }
type Op = { op: string; id: string; value?: unknown; ifSeq?: number };
interface Msg { id: string; conversation: string; seq: number; from: string; body: string; mentions: string[]; hops: 0; at: number; clientId?: string; subject?: string; via?: string; removed?: number; replyTo?: string; edited?: number }
interface Talk { id: string; title: string; /** Between two people, and no item of the workspace. */ dm?: true; members: Set<string>; messages: Msg[] }
export type Who = "sara" | "ben" | "priya" | "ben2";
const NAMES: Record<string, string> = { sara: "Sara Lind", ben: "Ben Ode", priya: "Priya Shah" };

export const APP = "local.leads", KEY = "record:leads:r1", TEAM = "k3y9k3y9";
const ACTIONS = [{
  id: `${APP}.leads.list.v1`, appId: APP, appName: "Leads", sideEffect: "none", input: { type: "object", properties: { stage: { type: "string", enum: ["New", "Approved", "Needs changes"] } } },
  output: { type: "object", "x-record": { one: "Lead", many: "Leads", title: "name", team: TEAM, fields: { name: "text", stage: "choice", owner: "text", notes: "long", nextSteps: "long" } }, properties: { items: { type: "array", items: { type: "object", properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
}];

export const world = {
  rooms: {} as Record<string, Record<string, Entry>>, talks: [] as Talk[], seq: 0, viewers: new Set<string>(), names: { ...NAMES } as Record<string, string>,
  /** Every write that was taken, as `who what where`. */
  did: [] as string[], events: [] as { by: string; ev: Record<string, unknown> }[], seen: {} as Record<string, number>, away: false, apps: ACTIONS as unknown[],
  /** Somebody chose who can do what in the app: the feed says that something was written there, and not what. */
  levels: false,
  /** What was taken out of a room: the Portal says that too to whoever asks what is new. */
  gone: [] as { room: string; id: string; seq: number; by: string }[],
  /** Who may change only what they added in the app ("Can add"), as the Portal holds them to it. */
  adders: new Set<string>(),
  /** What the Portal keeps of the changes in each room, newest first; one from before that (`keeps` off) has none. */
  past: {} as Record<string, Past[]>, keeps: false,
  /** The rooms do not answer (`away`: the discussions don't). */ out: false,
  /** Rooms somebody's level in the app no longer reaches, as `who app/room`. */
  shut: new Set<string>(),
};
export function newWorld(): void {
  Object.assign(world, { rooms: {}, talks: [], seq: 0, viewers: new Set(), names: { ...NAMES }, did: [], events: [], seen: {}, away: false, apps: ACTIONS, levels: false, gone: [], adders: new Set(), past: {}, keeps: false, out: false, shut: new Set() });
}
const happened = (by: string, ev: Record<string, unknown>) => { world.events.push({ by, ev: { orgId: "org", ...ev } }); };
const WS = { kind: "workspace", workspaceId: "ws" };
export const roomOf = (app: string, name: string) => (world.rooms[`${app}/${name}`] ??= {});
export const record = (id = "r1") => roomOf(APP, `${TEAM}.t-leads`)[id]?.value as Record<string, unknown> | undefined;
export const comments = () => Object.entries(roomOf(APP, `${TEAM}.comments`)).map(([id, e]) => ({ id, ...(e.value as { r: string; text: string; by: string; re?: string; said?: number }), who: e.by }));
export const approval = (id = "r1") => roomOf(APP, `${TEAM}.links`)[`approval:leads:${id}`]?.value;
export const messages = () => world.talks.flatMap((t) => t.messages);

/** As the Portal does it: somebody who goes on with a record within three minutes made one change. */
function keepPast(room: string, c: Pick<Past, "id" | "seq" | "by" | "before" | "after">): void {
  const all = world.past[room] ?? [], last = all.find((x) => x.id === c.id), at = Date.now(), kind = !c.after ? "gone" : c.before ? "edit" : last?.kind === "gone" ? "back" : "add";
  if (kind === "edit" && last && (last.kind === "add" || last.kind === "edit") && last.by === c.by && at - last.at < 180_000 && at - last.began < 600_000) Object.assign(last, { seq: c.seq, at, after: c.after });
  else all.unshift({ ...c, kind, began: at, at });
  world.past[room] = all.sort((a, b) => b.seq - a.seq);
}
export function write(by: string, app: string, name: string, ops: Op[]) {
  const room = roomOf(app, name), applied: object[] = [], rejected: object[] = [], out: object[] = [];
  ops.forEach((op, i) => {
    const now = room[op.id];
    if (op.ifSeq !== undefined && op.ifSeq !== (now?.seq ?? 0)) { rejected.push({ i, code: "conflict", current: now }); return; }
    if (app === APP && now && now.by !== by && world.adders.has(by)) { rejected.push({ i, code: "not_yours" }); return; }
    const seq = ++world.seq;
    keepPast(`${app}/${name}`, { id: op.id, seq, by, before: now?.value ?? null, after: op.op === "set" ? structuredClone(op.value) : null });
    if (op.op === "set") room[op.id] = { value: structuredClone(op.value), seq, by, at: Date.now() }; else { delete room[op.id]; world.gone.push({ room: `${app}/${name}`, id: op.id, seq, by }); }
    applied.push({ i, seq }); out.push({ ...op, seq, by, at: Date.now() });
    world.did.push(`${by} ${op.op} ${name} ${op.id}`);
  });
  if (out.length) happened(by, { type: "portal.collab.ops", scope: WS, target: { id: `${app}/${name}` }, data: { head: world.seq, ...(world.levels && app === APP ? {} : { ops: out }) } });
  return { applied, rejected };
}

let actual: Promise<typeof import("../api/client")> | undefined;
const real = () => (actual ??= vi.importActual<typeof import("../api/client")>("../api/client"));
const NOT = async (status: number, code: string) => { const { HostError } = await real(); throw new HostError(status, { code, message: "no" } as never); };
const conversation = (t: Talk) => ({
  id: t.id, org: "org", ...(t.dm ? { kind: "dm", scope: { kind: "org", id: "org" } } : { kind: "channel", open: true, title: t.title, scope: { kind: "workspace", id: "ws" } }), members: [...t.members], createdBy: "user:sara", createdAt: 1, head: t.messages.length, lastAt: 1,
  names: Object.fromEntries(Object.entries(world.names).filter(([id]) => t.members.has(`user:${id}`)).map(([id, n]) => [`user:${id}`, n])),
});
export const req = async (method: string, path: string, body?: { ops: Op[] }): Promise<unknown> => {
  const [, name = "", write_] = /collab\/workspace\/[^/]+\/([a-z0-9.-]+)(\/ops|\/past)?\?/.exec(path) ?? [], app = /app_id=([^&]+)/.exec(path)?.[1] ?? "", by = /account=([^&]+)/.exec(path)?.[1] ?? "";
  if (!name) return NOT(404, "not_found");
  if (world.out) return NOT(502, "upstream_error");
  if (world.shut.has(`${by} ${app}/${name}`)) return NOT(403, "collab_forbidden");
  if (write_ === "/past") {
    const id = new URLSearchParams(path.split("?")[1]).get("id") ?? "", now = roomOf(app, name)[id];
    return world.keeps ? structuredClone({ changes: (world.past[`${app}/${name}`] ?? []).filter((c) => c.id === id), names: world.names, days: 90, ...(now ? { now: { id, ...now } } : {}) }) : NOT(404, "not_found");
  }
  const since = Number(/since=(\d+)/.exec(path)?.[1] ?? 0);
  if (method === "GET" && since) return { head: world.seq, since, ops: Object.entries(roomOf(app, name)).filter(([, e]) => e.seq > since).map(([id, e]): object => ({ op: "set", id, ...structuredClone(e) })).concat(world.gone.filter((g) => g.room === `${app}/${name}` && g.seq > since).map(({ room: _, ...g }) => ({ op: "del", ...g }))) };
  if (method === "GET") return { head: world.seq, entries: structuredClone(roomOf(app, name)) };
  if (!write_) return {};
  // Whoever may only look can still answer what they were asked.
  if (world.viewers.has(by) && name !== "picks") return NOT(403, "forbidden");
  return write(by, app, name, body?.ops ?? []);
};
export const portal = async (by: string, method: string, path: string, sent: Record<string, unknown> = {}): Promise<unknown> => {
  if (world.away) return NOT(502, "upstream_error");
  if (path.endsWith("/members")) return { members: Object.entries(world.names).map(([userId, name]) => ({ userId, name, role: "member" })) };
  const [, id, rest = ""] = /^orgs\/org\/conversations(?:\/([^/?]+))?(.*)$/.exec(path) ?? [];
  if (!id) {
    if (method === "GET") return { conversations: world.talks.filter((t) => t.members.has(`user:${by}`)).map(conversation) };
    if (world.viewers.has(by)) return NOT(403, "read_only");
    const both = sent.kind === "dm" ? [`user:${by}`, ...(sent.members as string[])].sort() : null, title = both ? both.join(" and ") : String(sent.title);
    let t = world.talks.find((x) => x.title === title);
    if (!t) { t = { id: `cnv_${world.talks.length + 1}`, title, members: new Set(both), messages: [], ...(both ? { dm: true } : {}) }; world.talks.push(t); }
    t.members.add(`user:${by}`);
    return { conversation: conversation(t) };
  }
  const t = world.talks.find((x) => x.id === id);
  if (!t) return NOT(404, "not_found");
  // As the Portal has it: only who is in a discussion may read what was said there.
  if (method === "GET" && rest.startsWith("/messages") && !t.members.has(`user:${by}`)) return NOT(403, "forbidden");
  if (!rest) return { conversation: conversation(t) };
  if (method === "POST" && rest === "/messages") {
    if (world.viewers.has(by)) return NOT(403, "read_only");
    const again = t.messages.find((m) => m.from === `user:${by}` && m.clientId === sent.clientId);
    if (again && again.body !== sent.body && !again.edited && !again.removed) { const { HostError } = await real(); throw new HostError(409, { code: "conflict", message: "no", detail: { code: "client_id_reused" } } as never); }
    return { message: again ?? say(t, by, sent as { body: string }) };
  }
  if (method === "PATCH") {
    const m = t.messages.find((x) => `/messages/${x.id}` === rest), body = String(sent.body);
    if (!m) return NOT(404, "not_found");
    if (m.from !== `user:${by}`) return NOT(403, "forbidden");
    if (m.body !== body) correct(m, body);
    return { message: m };
  }
  if (method === "DELETE") {
    const m = t.messages.find((x) => `/messages/${x.id}` === rest);
    if (!m) return NOT(404, "not_found");
    if (m.from !== `user:${by}`) return NOT(403, "forbidden");
    takeBack(m);
    return { message: m };
  }
  const receipt = /^\/messages\/receipts\/(.+)$/.exec(rest)?.[1];
  if (receipt && !/^[\w-]{1,128}$/.test(receipt)) return NOT(400, "invalid_argument");
  if (receipt) { const m = t.messages.find((x) => x.from === `user:${by}` && x.clientId === receipt); return m ? { receipt: { messageId: m.id, seq: m.seq } } : NOT(404, "not_found"); }
  const q = new URLSearchParams(rest.split("?")[1]), since = Number(q.get("since") ?? 0), limit = Number(q.get("limit") ?? 50);
  return rest.startsWith("/messages?") ? { messages: structuredClone(t.messages.filter((m) => m.seq > since).slice(0, limit)) } : {};
};
/** As the Portal finds them: by id, and by a word that is "@" and the whole name without its spaces (crates/mini-portal/src/mentions.rs). */
const named = (body: string) => {
  const words = new Set(body.split(/\s+/).map((w) => w.replace(/[,.!:;]+$/, "")));
  return [...new Set([...[...body.matchAll(/@\{(user:[^{}]+)\}/g)].map((x) => x[1] ?? ""), ...Object.entries(world.names).flatMap(([id, n]) => (words.has(`@${n.replaceAll(" ", "")}`) ? [`user:${id}`] : []))])];
};
/** Somebody corrects what they wrote in a discussion. */
export function correct(m: Msg, body: string): void {
  Object.assign(m, { body, edited: Date.now(), mentions: named(body) });
  world.did.push(`${m.from.slice(5)} corrects ${m.id}`);
  happened(m.from.slice(5), { type: "portal.event", action: "message.changed", workspaceId: "ws", detail: { conversation: m.conversation, message: m.id, seq: m.seq } });
}
/** Somebody writes in a discussion, from wherever they are. */
export function say(t: Talk, by: string, m: { body: string; clientId?: string; subject?: string; via?: string; replyTo?: string }): Msg {
  const mentions = named(m.body), out: Msg = { id: `msg_${t.id.slice(4)}_${t.messages.length + 1}`, conversation: t.id, seq: t.messages.length + 1, from: `user:${by}`, mentions, hops: 0, at: Date.now(), ...m };
  for (const a of [`user:${by}`, ...mentions]) t.members.add(a);
  t.messages.push(out);
  world.did.push(`${by} says ${m.body.split("\n")[0]}`);
  happened(by, { type: "portal.message.created", ...(t.dm ? {} : { scope: WS }), data: { conversation: t.id, seq: out.seq, kind: t.dm ? "dm" : "channel", message: structuredClone(out) } });
  return out;
}
export function takeBack(m: Msg): void {
  Object.assign(m, { body: "This message was taken back.", removed: Date.now(), mentions: [] });
  world.did.push(`${m.from.slice(5)} takes back ${m.id}`);
  happened(m.from.slice(5), { type: "portal.event", action: "message.changed", workspaceId: "ws", detail: { conversation: m.conversation, message: m.id, seq: m.seq } });
}
/** The record's discussion, made if there is none. */
export function discussion(key = KEY, app = APP): Talk {
  const title = `comments:${app}:${key}`;
  let t = world.talks.find((x) => x.title === title);
  if (!t) { t = { id: `cnv_${world.talks.length + 1}`, title, members: new Set(["user:sara"]), messages: [] }; world.talks.push(t); }
  return t;
}
/** What happened since is told to one person's Mini, and it does what it does about it. */
export async function deliver(who: string, ms = 0): Promise<void> {
  await real();
  const { mayBeNamed, mayBeSaid } = await import("./recordLinksOpen"), news = world.events.slice(world.seen[who] ?? 0);
  world.seen[who] = world.events.length;
  for (const { by, ev } of news) { const to = { ...ev, account: who, mine: by === who } as never; await mayBeNamed(to)?.(); await mayBeSaid(to)?.(); }
  await rest(ms);
}
/** Until nothing is left to tell anyone, or it goes on without end. */
export async function settleAll(who: readonly string[] = Object.keys(world.names)): Promise<void> {
  for (let round = 0; round < 12; round++) {
    const before = world.events.length;
    for (const w of who) await deliver(w);
    await rest(10_000);
    if (world.events.length === before) return;
  }
  throw new Error(`still going: ${world.did.slice(-8).join(" | ")}`);
}
export const rest = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); for (let i = 0; i < 40; i++) await vi.advanceTimersByTimeAsync(0); };

/** The accounts of everybody, each in the same workspace. */
export const tree = (project?: string) => ({
  active: { account: "sara", org: "org", workspace: "sara/ws", ...(project ? { project: `sara/${project}` } : {}) }, local: [],
  accounts: Object.entries(world.names).map(([id, name]) => { const role = world.viewers.has(id) ? "viewer" : "member"; return { id, status: "online", user: { id, name }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: `${id}/ws`, name: "Sales", role, projects: [{ id: `${id}/pr`, name: "Secret", role }] }] }] }; }),
}) as never;
