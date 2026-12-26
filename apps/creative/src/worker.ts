// The headless half of Creative: the widget with the person's sessions, read from the keys the view's rooms keep on this device
// (`collab/v1/…`), and the widget's box. It never asks a shared session's server, so of a shared one it knows what was last seen here.
import type { WidgetData } from "@mini/types";
import { collabScopeKey } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { offerData, type OffersData } from "@mini/sdk/offerData";
import { addCards, cameOut, changeCard, editCard, findSessions, letIn, letInSessionCards, readOne, startSession, synthesizeSession, takeBack } from "./agentSessions";
import { addIdea, type Idea, roomPrefix, takeIdeaBack } from "./box";
import { KEPT_PREFIX } from "./keptPrefix";
import { NO_SHELF, readShelf, SHELF_ROOM } from "./shelf";
import { type Entry, type Item, itemProblem, roomOf, type SessionInfo, SESSIONS_ROOM } from "./model";
import { ideaGoesTo, rowsOf, sessionsWidget } from "./widget";

export type CreativeActions = {
  "creative.widget.sessions.v1": { input: Record<string, never> | undefined; output: WidgetData };
  "creative.idea.add.v1": { input: { text: string; session?: string }; output: Idea & { undo: { action: string; input: Idea; title: string } } };
  "creative.idea.undo.v1": { input: Idea; output: { removed: boolean } };
  "creative.sessions.find.v1": { input: unknown; output: Awaited<ReturnType<typeof findSessions>> };
  "creative.sessions.cards.v1": { input: unknown; output: Awaited<ReturnType<typeof findSessions>> };
  "creative.session.read.v1": { input: unknown; output: Awaited<ReturnType<typeof readOne>> };
  "creative.session.synthesize.v1": { input: unknown; output: Awaited<ReturnType<typeof synthesizeSession>> };
  "creative.outcomes.list.v1": { input: unknown; output: Awaited<ReturnType<typeof cameOut>> };
  "creative.session.start.v1": { input: unknown; output: Awaited<ReturnType<typeof startSession>> };
  "creative.cards.add.v1": { input: unknown; output: Awaited<ReturnType<typeof addCards>> };
  "creative.card.change.v1": { input: unknown; output: Awaited<ReturnType<typeof changeCard>> };
  "creative.card.edit.v1": { input: unknown; output: Awaited<ReturnType<typeof editCard>> };
  "creative.cards.undo.v1": { input: unknown; output: Awaited<ReturnType<typeof takeBack>> };
};

/** Sessions of the list, and entries of one session, that one look reads. A larger session says nothing of what it came to. */
const SESSIONS_MAX = 300, ENTRIES_MAX = 150;
/** Rows whose cards are read. */
const READ = 3;

/** The widget and its box are the person's alone: an agent, a run or another app hears of no session here and writes nothing. What
 *  Mini's Agent may do once the person allows it is in agentSessions.ts. */
const isPerson = ({ actor: a, task }: WorkerCtx): boolean => !task && (a.kind === "user" || a.kind === "system" || (a.kind === "app" && a.appId === "dev.mini.creative"));
const personOnly = (ctx: WorkerCtx): void => { if (!isPerson(ctx)) throw Object.assign(new Error("Only you can put an idea in your sessions from here."), { code: "forbidden" }); };

async function entriesAt<T>(ctx: WorkerCtx, room: string, limit: number): Promise<Entry<T>[]> {
  const prefix = `${room}/e/`;
  const rows = (await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit }))?.entries ?? [];
  return rows.flatMap(({ key, value }) => {
    const r = value as { value?: unknown; tomb?: unknown } | null | undefined;
    return r && typeof r === "object" && r.tomb !== true && r.value ? [{ id: key.slice(prefix.length), value: r.value as T }] : [];
  });
}

/** When this person last had each session open on this device (waitingFor.ts `markLooked`), whoever is signed in. */
async function lookedAt(ctx: WorkerCtx, scope: string): Promise<Map<string, number>> {
  const mark = `:creative.looked.${scope}.`, out = new Map<string, number>();
  const keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: KEPT_PREFIX }))?.keys ?? []).filter((k) => k.includes(mark)).slice(0, 400);
  if (!keys.length) return out;
  const { values } = await ctx.cap<{ values?: Record<string, { v?: unknown } | null> }>("storage.kv", "getMany", { keys });
  for (const [k, stored] of Object.entries(values ?? {})) {
    const at = Number(stored?.v), session = k.slice(k.indexOf(mark) + mark.length);
    if (Number.isFinite(at) && at > (out.get(session) ?? 0)) out.set(session, at);
  }
  return out;
}

async function look(ctx: WorkerCtx, now: number): Promise<WidgetData> {
  const { account, org, workspace, project } = ctx.context, own = !account;
  if (!isPerson(ctx)) return sessionsWidget({ rows: [], count: 0, cards: new Map(), own: false, idea: null, now });
  const scope = own ? collabScopeKey("personal", { workspaceId: workspace }) : collabScopeKey(project ? "project" : "workspace", { account, orgId: org, workspaceId: workspace, projectId: project });
  const at = (room: string): string => (own ? roomPrefix(room) : `collab/v1/t/${scope}/${room}`);
  const [listed, shelf, looked] = await Promise.all([entriesAt<SessionInfo>(ctx, at(SESSIONS_ROOM), SESSIONS_MAX), entriesAt(ctx, at(SHELF_ROOM), SESSIONS_MAX).then(readShelf).catch(() => NO_SHELF), lookedAt(ctx, scope).catch(() => new Map<string, number>())]);
  // What was archived is off this list too, unless it is planned again.
  const shown = listed.filter((e) => !shelf.archived.has(e.id) || (e.value.ends ?? 0) > now);
  const { rows, count } = rowsOf(shown, looked, now), cards = new Map<string, Entry<Item>[]>();
  await Promise.all(rows.slice(0, READ).map(async ({ listed: l }) => {
    const all = await entriesAt<Item>(ctx, at(roomOf(l.session)), ENTRIES_MAX).catch(() => null);
    if (all && all.length < ENTRIES_MAX) cards.set(l.session, all.filter((e) => itemProblem(e.value) === null));
  }));
  return sessionsWidget({ rows, count, cards, own, idea: own ? ideaGoesTo(shown, looked, now) : null, now });
}

export default defineWorker<CreativeActions & OffersData>({
  "creative.widget.sessions.v1": (_input, ctx) => look(ctx, Date.now()),
  async "creative.idea.add.v1"(input, ctx) {
    personOnly(ctx);
    if (ctx.context.account) throw Object.assign(new Error("Open the session in Creative to add to it: it is shared, and everyone in it sees what is added."), { code: "conflict" });
    const idea = await addIdea(ctx, input, Date.now(), Math.random);
    return { ...idea, undo: { action: "creative.idea.undo.v1", input: idea, title: "Take the idea off again" } };
  },
  async "creative.idea.undo.v1"(input, ctx) { personOnly(ctx); return takeIdeaBack(ctx, input, Date.now()); },
  async "creative.sessions.find.v1"(input, ctx) { letIn(ctx, ctx.task); return findSessions(ctx, input, Date.now()); },
  async "creative.sessions.cards.v1"(input, ctx) { letInSessionCards(ctx, ctx.task); return findSessions(ctx, input, Date.now()); },
  async "creative.session.read.v1"(input, ctx) { letIn(ctx, ctx.task); return readOne(ctx, input, Date.now()); },
  async "creative.session.synthesize.v1"(input, ctx) { letIn(ctx, ctx.task); return synthesizeSession(ctx, input, Date.now()); },
  async "creative.outcomes.list.v1"(input, ctx) { letIn(ctx, ctx.task); return cameOut(ctx, input, Date.now()); },
  async "creative.session.start.v1"(input, ctx) { letIn(ctx, ctx.task); return startSession(ctx, input, Date.now(), Math.random); },
  async "creative.cards.add.v1"(input, ctx) { letIn(ctx, ctx.task); return addCards(ctx, input, Date.now(), Math.random); },
  async "creative.card.change.v1"(input, ctx) { letIn(ctx, ctx.task); return changeCard(ctx, input, Date.now()); },
  async "creative.card.edit.v1"(input, ctx) { letIn(ctx, ctx.task); return editCard(ctx, input, Date.now()); },
  async "creative.cards.undo.v1"(input, ctx) { letIn(ctx, ctx.task); return takeBack(ctx, input, Date.now()); },
  ...offerData({
    async sessions(ctx) {
      // Shared data is strictly scoped to personal sessions on this device; team sessions and people's names never leave.
      if (ctx.context.account) return [];
      const found = await findSessions(ctx, { limit: 20 }, Date.now());
      return found.sessions.map((s) => ({
        id: s.id,
        title: s.title,
        kind: s.kind,
        state: s.state,
        date: s.date,
        cameTo: s.cameTo ?? "",
        archived: s.archived === true,
      }));
    },
    async outcomes(ctx) {
      if (ctx.context.account) return [];
      const listed = await cameOut(ctx, { limit: 100 }, Date.now());
      return listed.items.map((item) => ({
        session: item.session,
        title: item.title,
        what: item.what,
        text: item.text,
        open: item.open,
        date: item.date,
      }));
    },
  }),
});
