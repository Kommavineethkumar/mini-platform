import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type Context, type Draft, type Health, healthLabel, personal, readiness } from "./core";
import { board, makeDraft, milestones, post, signs, updates, type Client } from "./service";
export function clientFor(ctx: WorkerCtx): Client {
  return {
    get: async <T>(key: string) => (await ctx.cap<{ value?: T }>("storage.kv", "get", { key })).value ?? null,
    set: async (key, value) => { await ctx.cap("storage.kv", "set", { key, value }); },
    request: async <T>(method: "GET" | "POST", path: string, body?: unknown) => {
      const r = await ctx.cap<{ status: number; body: any }>("portal.api", "request", { account: ctx.context.account, method, path, body });
      if (r.status < 200 || r.status >= 300) { const e = r.body?.error; throw Object.assign(new Error(e?.message ?? `The portal answered ${r.status}.`), { code: e?.code, detail: e?.detail }); }
      return r.body as T;
    }, invoke: (action, input) => ctx.invoke(action, input),
  };
}
type Actions = {
  "checkin.draft.v1": { input: Record<string, never>; output: Draft };
  "checkin.post.v1": { input: { done?: string; next?: string; blockers?: string; health: Health }; output: { update: unknown } };
  "checkin.widget.latest.v1": { input: Record<string, never>; output: { kind: "list"; title: string; items: { title: string; subtitle: string }[] } };
};
export default defineWorker<Actions>({
  async "checkin.draft.v1"(_input, ctx) { return makeDraft(clientFor(ctx), ctx.context as Context); },
  async "checkin.post.v1"(input, ctx) { return { update: await post(clientFor(ctx), ctx.context as Context, { done: input.done ?? "", next: input.next ?? "", blockers: input.blockers ?? "", health: input.health }) }; },
  async "checkin.widget.latest.v1"(_input, ctx) {
    const c = ctx.context as Context, client = clientFor(ctx);
    const list = await updates(client, c);
    const items = list.slice(0, 4).map(u => ({ title: u.title || u.author?.name || "Check-in", subtitle: healthLabel(u.health) }));
    const ms = await milestones(client, c);
    if (ms[0]) { const b = await board(client, c); const tasks = personal(c) ? b.tasks : b.tasks.filter(t => t.milestoneId === ms[0]!.id); const r = readiness(tasks, await signs(client, c, ms[0].id), b.doneColumn); items.push({ title: ms[0].title, subtitle: r.ready ? "Ready for release" : `${r.done} of ${r.total} tasks complete` }); }
    return { kind: "list", title: "Team check-ins", items };
  },
});
