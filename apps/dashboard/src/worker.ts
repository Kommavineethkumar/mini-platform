// Headless actions, so the Agent (or the CLI) can use the Dashboard with its view closed.
//  - dashboard.widget.add.v1: queue a widget spec; the Dashboard turns the queue into widgets when it is open.
//  - dashboard.tile.add.v1, dashboard.tile.remove.v1: put an app's widget or a pinned action there, and take back what that added.
//  - dashboard.widgets.list.v1: what is on the Dashboard now, and the same as a shareable layout part (`layout`).
//  - dashboard.launcher.links.v1: the person's own quick links, for the launcher's search. Nobody else is told an address.
//  - dashboard.widgets.read.v1: the first widgets the Dashboard last drew, as drawable data, for another app's start page. Read-only.
//    Not resolved here: a worker cannot read an app's widget (the host's widget runtime is HTTP only), so the open Dashboard keeps
//    a note (startPublisher.ts) and this hands it back, each card at most three hours old (`START_MAX_AGE_MS`). Recent activity is
//    the exception: it is built here from `activity.read` each time. With nothing fresh to hand over after the person has used the
//    Dashboard, `stale: true` lets the new tab page say so.
//  - dashboard.team.list.v1: the team part of the Dashboard for Chat, from this device's last known copies. Read-only.
//  - dashboard.layout.apply.v1: a shared layout's Dashboard part the person chose to apply (the shell's layout picker); it
//    replaces the widgets the next time the Dashboard opens.
import { defineWorker } from "@mini/sdk/worker";
import { DOC_KEY, sanitizeDoc } from "./core/doc";
import { activityWidget } from "./core/activityWidget";
import { INBOX_PREFIX, queueLayout, queueSpec, queueTile, queueTileRemoval, type TileSpec, type WidgetSpec } from "./core/inbox";
import { dashboardPartOf } from "./core/layoutPart";
import { START_KEY, activityCard, answerStart, startLimit, type StartAnswer, type StartLayout } from "./core/startWidgets";
import { linksFound } from "./core/linksFound";
import type { LauncherAnswer } from "@mini/types";
import { TEAM_KEYS, teamForAgent, type TeamAnswer } from "./core/teamForAgent";
import type { DashboardPart } from "@mini/types/layoutBundle";
import type { WidgetData } from "./core/types";

export type Actions = {
  "dashboard.widget.add.v1": { input: WidgetSpec; output: { queued: boolean; id?: string; note?: string } };
  "dashboard.tile.add.v1": { input: TileSpec; output: { queued: boolean; id?: string; note?: string } };
  "dashboard.tile.remove.v1": { input: { ids: string[] }; output: { queued: boolean; note?: string } };
  "dashboard.widget.activity.v1": { input: { limit?: number } | undefined; output: WidgetData };
  "dashboard.widgets.list.v1": { input: Record<string, never>; output: { widgets: { id: string; title: string; size: string; source: string }[]; layout?: DashboardPart; customsLeftOut?: number } };
  "dashboard.launcher.links.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "dashboard.widgets.read.v1": { input: { limit?: number } | undefined; output: StartAnswer };
  "dashboard.team.list.v1": { input: Record<string, never> | undefined; output: TeamAnswer };
  "dashboard.layout.apply.v1": { input: { name?: string; items: unknown[] }; output: { queued: boolean; id?: string; note?: string } };
};

export default defineWorker<Actions>({
  async "dashboard.widget.add.v1"(input, ctx) {
    const r = queueSpec([], input);
    if (r.error || !r.entry) throw Object.assign(new Error(r.error ?? "That widget spec is not valid."), { code: "invalid_input" });
    await ctx.cap("storage.kv", "set", { key: INBOX_PREFIX + r.entry.id, value: r.entry });
    ctx.log("widget queued", String((r.entry as { id?: string }).id));
    return { queued: true, id: (r.entry as { id?: string }).id, note: "It appears on the Dashboard the next time it is open." };
  },

  // The Widget Gallery (shell) puts an app's widget, or a pinned action, on the Dashboard even when the Dashboard is closed.
  async "dashboard.tile.add.v1"(input, ctx) {
    const r = queueTile([], input);
    if (r.error || !r.entry) throw Object.assign(new Error(r.error ?? "That tile is not valid."), { code: "invalid_input" });
    await ctx.cap("storage.kv", "set", { key: INBOX_PREFIX + r.entry.id, value: r.entry });
    return { queued: true, id: (r.entry as { id?: string }).id, note: "It appears on the Dashboard the next time it is open." };
  },

  // The way back from the add above. Queued like it, because the open Dashboard is the only writer of its own layout.
  async "dashboard.tile.remove.v1"(input, ctx) {
    const r = queueTileRemoval(input);
    if (r.error || !r.entry) throw Object.assign(new Error(r.error ?? "Those tiles are not valid."), { code: "invalid_input" });
    await ctx.cap("storage.kv", "set", { key: INBOX_PREFIX + r.entry.id, value: r.entry });
    return { queued: true, note: "They leave the Dashboard the next time it is open." };
  },

  async "dashboard.widget.activity.v1"(input, ctx) {
    const r = await ctx.cap<unknown>("activity.read", "list", { limit: 200 });
    return activityWidget(r, typeof input?.limit === "number" ? input.limit : 5);
  },

  async "dashboard.launcher.links.v1"(_input, ctx) {
    const person = !ctx.task && (ctx.actor.kind === "user" || ctx.actor.kind === "system");
    return linksFound(person ? sanitizeDoc((await ctx.cap<{ value?: unknown } | undefined>("storage.kv", "get", { key: DOC_KEY }))?.value) : null);
  },
  async "dashboard.widgets.list.v1"(_input, ctx) {
    const cur = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: DOC_KEY });
    const doc = sanitizeDoc(cur?.value);
    const widgets = (doc?.items ?? []).map((i) => ({
      id: i.id, size: i.size,
      title: i.title ?? (i.ref.t === "custom" ? doc!.customs[i.ref.id]?.title ?? "Widget" : i.ref.t === "builtin" ? i.ref.id : i.ref.t === "action" ? i.ref.label : `${i.ref.app}/${i.ref.widget}`),
      source: i.ref.t === "custom" ? `action ${doc!.customs[i.ref.id]?.source.action}` : i.ref.t === "builtin" ? "built in" : i.ref.t === "action" ? `pinned action ${i.ref.action}` : `${i.ref.app} widget ${i.ref.widget}`,
    }));
    const { part, left } = dashboardPartOf(doc);
    return { widgets, ...(part ? { layout: part } : {}), ...(left ? { customsLeftOut: left } : {}) };
  },

  async "dashboard.widgets.read.v1"(input, ctx) {
    const limit = startLimit(input);
    const cur = await ctx.cap<{ value?: unknown } | undefined>("storage.kv", "get", { key: START_KEY });
    const now = Date.now();
    const note = cur?.value;
    // Never used the Dashboard (no note): nothing to hand over and nothing to say.
    if (!(typeof note === "object" && note !== null && (note as { v?: unknown }).v === 1)) return { widgets: [] };
    // The layout says which widgets are still there and in what order, and whether Recent activity is one of them.
    const layoutDoc = sanitizeDoc((await ctx.cap<{ value?: unknown } | undefined>("storage.kv", "get", { key: DOC_KEY }))?.value);
    let layout: StartLayout | undefined;
    if (layoutDoc) {
      layout = { order: layoutDoc.items.map((i) => i.id) };
      const inst = layoutDoc.items.find((i) => i.ref.t === "builtin" && i.ref.id === "activity");
      if (inst) {
        // A refused or failed read (the person took the area back) leaves the card out; the note's old copy is never used instead.
        const rows = await ctx.cap<unknown>("activity.read", "list", { limit: 200 }).catch(() => null);
        layout.activity = { id: inst.id, card: activityCard(inst, rows, now) };
      }
    }
    return answerStart(note, limit, now, layout);
  },

  // A worker cannot open the team's rooms: what it reads is what the open Dashboard last saw, and the answer says how old that is.
  async "dashboard.team.list.v1"(_input, ctx) {
    const read = async (key: string) => [key, (await ctx.cap<{ value?: unknown } | undefined>("storage.kv", "get", { key }))?.value] as const;
    return teamForAgent(Object.fromEntries(await Promise.all(TEAM_KEYS.map(read))), Date.now());
  },

  async "dashboard.layout.apply.v1"(input, ctx) {
    const r = queueLayout(input);
    if (r.error || !r.entry) throw Object.assign(new Error(r.error ?? "That layout is not valid."), { code: "invalid_input" });
    await ctx.cap("storage.kv", "set", { key: INBOX_PREFIX + r.entry.id, value: r.entry });
    return { queued: true, id: (r.entry as { id?: string }).id, note: "The Dashboard shows it the next time it is open." };
  },
});
