// Bot work and bot mail over the portal API, as the signed-in owner: the worker reaches it through `portal.api`, the view
// through `mini.portal`. Paths are the portal's own (docs/PORTAL_API.md); every answer is checked here, at the boundary.
import { botAddress, parseConversation, parseMessage, type Address, type BotAddress, type MailItem, type Message } from "@mini/types";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { MailboxPort } from "../core/mail-watch";
import type { BotMemberInfo, MailPort, MailSent, WorkAssignPort } from "../core/types";
import type { WorkPortal } from "../core/work-run";
import type { WorkTask } from "../core/work";

/** One portal call: the parsed body of a 2xx answer, else an error with the portal's `code`. */
export type PortalCall = (method: string, path: string, body?: unknown) => Promise<any>;

const enc = encodeURIComponent;

function portalError(status: number, body: unknown): Error {
  const e = (body && typeof body === "object" ? (body as { error?: { code?: string; message?: string; detail?: unknown } }).error : undefined) ?? {};
  const code = e.code ?? (status === 409 ? "conflict" : status === 404 ? "not_found" : status === 403 ? "forbidden" : "upstream_error");
  return Object.assign(new Error(e.message ?? `The portal answered ${status}.`), { code, status, ...(e.detail !== undefined ? { detail: e.detail } : {}) });
}

/** The worker's portal: `portal.api/request` on the invocation's account, or on `account` when the invocation has none (a personal workspace). */
export function workerPortal(ctx: WorkerCtx, account?: string): PortalCall {
  const on = ctx.context?.account ?? account;
  return async (method, path, body) => {
    const r = await ctx.cap<{ status: number; body: unknown }>("portal.api", "request", { method, path: path.replace(/^\/+/, ""), ...(body !== undefined ? { body } : {}), ...(on ? { account: on } : {}) });
    if (r && r.status >= 200 && r.status < 300) return r.body;
    throw portalError(r?.status ?? 502, r?.body);
  };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

function asTask(x: unknown): WorkTask {
  if (!isObj(x) || typeof x.id !== "string") throw Object.assign(new Error("The portal sent a task Mini cannot read."), { code: "upstream_error" });
  return x as unknown as WorkTask;
}

export const ownerWorkQueuePath = (org: string) => `orgs/${enc(org)}/work?owner=me`;

export function workQueueTasks(reply: unknown): WorkTask[] {
  const tasks = isObj(reply) ? reply.tasks ?? [] : [];
  if (!Array.isArray(tasks)) throw Object.assign(new Error("The portal sent a work queue Mini cannot read."), { code: "upstream_error" });
  return tasks.map(asTask);
}

export function workPortal(call: PortalCall, org: string): WorkPortal {
  return {
    task: async (id) => asTask((await call("GET", `tasks/${enc(id)}/work`))?.task),
    queue: async () => workQueueTasks(await call("GET", ownerWorkQueuePath(org))),
    move: async (id, m) => asTask((await call("POST", `tasks/${enc(id)}/work`, m))?.task),
    declineReport: async (id, host, reviewed) => asTask((await call("POST", `tasks/${enc(id)}/work/decline-report`, {
      host, run: reviewed.run, reportHash: reviewed.hash,
    }))?.task),
    renew: async (id, host) => { await call("POST", `tasks/${enc(id)}/work/renew`, { host }); },
    column: async (id, column, via) => { await call("PATCH", `tasks/${enc(id)}`, { column, via }); },
  };
}

export function membersOf(x: unknown): BotMemberInfo[] {
  const list = isObj(x) && Array.isArray(x.bots) ? x.bots : [];
  return list.filter((b): b is BotMemberInfo => isObj(b) && typeof b.address === "string" && typeof b.name === "string");
}

export function assignPort(call: PortalCall, org: string): WorkAssignPort {
  return {
    members: async () => membersOf(await call("GET", `orgs/${enc(org)}/bots/members`)),
    subtask: async (t) => {
      const board = t.projectId ? `projects/${enc(t.projectId)}` : `workspaces/${enc(t.workspaceId)}`;
      const r = await call("POST", `${board}/tasks`, { title: t.title, notes: t.notes, assignee: t.to, parentId: t.parentId, as: t.as });
      const made = isObj(r) && isObj(r.task) ? r.task : {};
      return { id: String(made.id ?? ""), title: String(made.title ?? t.title) };
    },
  };
}

/** Registration of one bot (Bot Studio's "Can take work"). */
export const registerBot = (call: PortalCall, org: string, b: { address: BotAddress; name: string; role?: string; acceptsFrom: string; workspaceId?: string; colleagues?: string }) =>
  call("PUT", `orgs/${enc(org)}/bots/members`, b);
export const unregisterBot = (call: PortalCall, org: string, address: BotAddress) =>
  call("DELETE", `orgs/${enc(org)}/bots/members?address=${enc(address)}`);

/**
 * The colleagues row of a bot's rules on every org of this portal that has the bot registered, not only the one in view: the
 * portal acts on it (`never` offers the bot to nobody else and refuses their work) wherever the bot takes work. Each
 * registration keeps its own name, role, audience and workspace. Returns the orgs it changed.
 */
export async function mirrorColleagues(call: PortalCall, botId: string, colleagues: string): Promise<string[]> {
  const me = await call("GET", "me");
  const myId = typeof me?.user?.id === "string" ? me.user.id : "";
  const address = myId ? botAddress(myId, botId) : null;
  if (!address) return [];
  const orgs: string[] = Array.isArray(me?.orgs) ? me.orgs.map((o: { id?: unknown }) => o?.id).filter((id: unknown): id is string => typeof id === "string") : [];
  const changed: string[] = [];
  for (const org of orgs) {
    const mine = membersOf(await call("GET", `orgs/${enc(org)}/bots/members`).catch(() => undefined)).find((m) => m.mine && m.address === address);
    if (!mine || mine.colleagues === colleagues) continue;
    await registerBot(call, org, { address, name: mine.name, ...(mine.role ? { role: mine.role } : {}), acceptsFrom: mine.acceptsFrom, colleagues, ...(mine.workspaceId ? { workspaceId: mine.workspaceId } : {}) });
    changed.push(org);
  }
  return changed;
}

// ---------------------------------------------------------------- mail, where the worker reads it

/** A short stable hash: the same send asked twice gets the same `clientId`, and the portal keeps it once. */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

const sentOf = (m: Message): MailSent => ({ queued: false, id: m.id, conversation: m.conversation, hops: m.hops });

/** The worker's mailbox and mail as the owner's bots: the same portal routes the host forwards for `mini.messages`. */
export function portalMail(call: PortalCall, org: string, owner: string): MailboxPort & MailPort {
  const messages = (r: unknown): Message[] => (isObj(r) && Array.isArray(r.messages) ? r.messages : []).map(parseMessage).filter((m): m is Message => m !== null);
  const post = async (conversation: string, body: Record<string, unknown>): Promise<MailSent> => {
    const m = parseMessage((await call("POST", `orgs/${enc(org)}/conversations/${enc(conversation)}/messages`, body))?.message);
    if (!m) throw Object.assign(new Error("The portal sent a message Mini cannot read."), { code: "upstream_error" });
    return sentOf(m);
  };
  return {
    address: (botId) => botAddress(owner, botId) ?? undefined,
    inbox: async (as) => {
      const r = await call("GET", `orgs/${enc(org)}/mailbox?as=${enc(as)}`);
      return (isObj(r) && Array.isArray(r.mail) ? r.mail : []).map(parseConversation).filter((c: MailItem | null): c is MailItem => c !== null);
    },
    after: async (conversation, since) => messages(await call("GET", `orgs/${enc(org)}/conversations/${enc(conversation)}/messages?since=${since}&limit=100`)),
    markRead: async (conversation, seq, as) => { await call("POST", `orgs/${enc(org)}/conversations/${enc(conversation)}/read`, { seq, as }); },
    reply: (m) => post(m.conversation, { body: m.body, replyTo: m.replyTo, from: m.from, clientId: `bot:${fnv(`${m.from}|${m.replyTo}|${m.body}`)}`, ...(m.subject ? { subject: m.subject } : {}) }),
    send: async (m) => {
      const key = fnv(`${m.from}|${m.to.join(",")}|${m.subject}|${m.body}`);
      const c = parseConversation((await call("POST", `orgs/${enc(org)}/conversations`, { kind: "mail", title: [...m.subject.trim()].slice(0, 120).join(""), members: m.to as Address[], from: m.from, clientId: `bot:${key}:conversation` }))?.conversation);
      if (!c) throw Object.assign(new Error("The portal sent a conversation Mini cannot read."), { code: "upstream_error" });
      return post(c.id, { body: m.body, subject: m.subject, from: m.from, clientId: `bot:${key}` });
    },
  };
}
