// Headless actions, so the Agent (or the CLI) can use the Dashboard with its view closed.
//  - dashboard.widget.add.v1: queue a widget spec; the Dashboard turns the queue into widgets when it is open.
//  - dashboard.widgets.list.v1: what is on the Dashboard now.
import { defineWorker } from "@mini/sdk/worker";
import { DOC_KEY, sanitizeDoc } from "./core/doc";
import { activityWidget } from "./core/activityWidget";
import { INBOX_KEY, queueSpec, queueTile, type TileSpec, type WidgetSpec } from "./core/inbox";
import type { WidgetData } from "./core/types";

export type Actions = {
  "dashboard.widget.add.v1": { input: WidgetSpec; output: { queued: boolean; id?: string; note?: string } };
  "dashboard.tile.add.v1": { input: TileSpec; output: { queued: boolean; id?: string; note?: string } };
  "dashboard.widget.activity.v1": { input: { limit?: number } | undefined; output: WidgetData };
  "dashboard.widgets.list.v1": { input: Record<string, never>; output: { widgets: { id: string; title: string; size: string; source: string }[] } };
};

export default defineWorker<Actions>({
  async "dashboard.widget.add.v1"(input, ctx) {
    const cur = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: INBOX_KEY });
    const r = queueSpec(cur?.value, input);
    if (r.error || !r.entry) throw new Error(r.error ?? "That widget spec is not valid.");
    await ctx.cap("storage.kv", "set", { key: INBOX_KEY, value: r.inbox });
    ctx.log("widget queued", String((r.entry as { id?: string }).id));
    return { queued: true, id: (r.entry as { id?: string }).id, note: "It appears on the Dashboard the next time it is open." };
  },

  // The Widget Gallery (shell) puts an app's widget, or a pinned action, on the Dashboard even when the Dashboard is closed.
  async "dashboard.tile.add.v1"(input, ctx) {
    const cur = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: INBOX_KEY });
    const r = queueTile(cur?.value, input);
    if (r.error || !r.entry) throw new Error(r.error ?? "That tile is not valid.");
    await ctx.cap("storage.kv", "set", { key: INBOX_KEY, value: r.inbox });
    return { queued: true, id: (r.entry as { id?: string }).id, note: "It appears on the Dashboard the next time it is open." };
  },

  async "dashboard.widget.activity.v1"(input, ctx) {
    const r = await ctx.cap<unknown>("activity.read", "list", { limit: 30 });
    return activityWidget(r, typeof input?.limit === "number" ? input.limit : 5);
  },

  async "dashboard.widgets.list.v1"(_input, ctx) {
    const cur = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: DOC_KEY });
    const doc = sanitizeDoc(cur?.value);
    const widgets = (doc?.items ?? []).map((i) => ({
      id: i.id, size: i.size,
      title: i.title ?? (i.ref.t === "custom" ? doc!.customs[i.ref.id]?.title ?? "Widget" : i.ref.t === "builtin" ? i.ref.id : i.ref.t === "action" ? i.ref.label : `${i.ref.app}/${i.ref.widget}`),
      source: i.ref.t === "custom" ? `action ${doc!.customs[i.ref.id]?.source.action}` : i.ref.t === "builtin" ? "built in" : i.ref.t === "action" ? `pinned action ${i.ref.action}` : `${i.ref.app} widget ${i.ref.widget}`,
    }));
    return { widgets };
  },
});
