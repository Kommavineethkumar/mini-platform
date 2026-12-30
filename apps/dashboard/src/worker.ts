// Headless actions, so the Agent (or the CLI) can use the Dashboard with its view closed.
//  - dashboard.widget.add.v1: queue a widget spec; the Dashboard turns the queue into widgets when it is open.
//  - dashboard.tile.add.v1: put an app's widget, one of the Dashboard's own or a pinned action there. dashboard.tile.remove.v1 and
//    dashboard.tile.update.v1: take any widget off, resize it or move it. Queued too, because the open Dashboard is the only writer of
//    its layout; there Undo takes it back like a change made by hand. A copy of what was taken off is kept here for 30 days
//    (dashboard.tile.restore.v1), since that Undo goes with its window and a widget can hold what the person typed, like their links.
//  - dashboard.widgets.available.v1 is the view's (widgetsForAgent.ts): a worker cannot ask which widgets the apps have.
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
//  - There can be several dashboards (core/pages.ts). Each action takes an optional `dashboard`, by its name; without one it means the
//    one in front. A widget's id says by itself which one it is on.
import { cut } from "./core/cut";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { sanitizeDoc } from "./core/doc";
import { FRONT_KEY, PAGES_KEY, pageById, pageKey, readPages, type Page } from "./core/pages";
import { askedPage } from "./core/pagesAsked";
import { activityWidget } from "./core/activityWidget";
import { INBOX_PREFIX, MAX_OFF, OFF_DAYS, OFF_PREFIX, type OffTiles, type TileChange, type TileSpec, type WidgetSpec, queueLayout, queueSpec, queueTile, queueTileChange, queueTileRemoval, queueTileReturn, tilesOff } from "./core/inbox";
import { builtinSpec } from "./core/builtins";
import type { Doc, Instance } from "./core/types";
import { dashboardPartOf } from "./core/layoutPart";
import { START_KEY, activityCard, answerStart, startLimit, type StartAnswer, type StartLayout } from "./core/startWidgets";
import { linksFound } from "./core/linksFound";
import type { LauncherAnswer } from "@mini/types";
import { TEAM_KEYS, teamForAgent, type TeamAnswer } from "./core/teamForAgent";
import type { DashboardPart } from "@mini/types/layoutBundle";
import type { WidgetData } from "./core/types";
import type { Available, AvailableInput } from "./core/widgetsAvailable";

/** Which dashboard it is about, by its name. The one in front when left out. */
interface On { dashboard?: string }
/** How to take a change back: one of the Dashboard's own actions and its input (CONTRACT "Undo from the bar"). */
interface Undo { action: string; input: Record<string, unknown>; title: string }

export type Actions = {
  "dashboard.widget.add.v1": { input: WidgetSpec & On; output: { queued: boolean; id?: string; note?: string } };
  "dashboard.tile.add.v1": { input: TileSpec & On; output: { queued: boolean; id?: string; note?: string; undo?: Undo } };
  "dashboard.tile.remove.v1": { input: { ids: string[] }; output: { queued: boolean; note?: string; undo?: Undo } };
  "dashboard.tile.update.v1": { input: TileChange; output: { queued: boolean; note?: string; undo?: Undo } };
  "dashboard.tile.restore.v1": { input: { removal: string }; output: { queued: boolean; note?: string } };
  "dashboard.widgets.available.v1": { input: AvailableInput | undefined; output: Available };
  "dashboard.widget.activity.v1": { input: { limit?: number } | undefined; output: WidgetData };
  "dashboard.widgets.list.v1": { input: On | undefined; output: { dashboard?: { id: string; name: string }; dashboards?: { id: string; name: string }[]; widgets: { id: string; title: string; size: string; source: string }[]; layout?: DashboardPart; customsLeftOut?: number } };
  "dashboard.launcher.links.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "dashboard.widgets.read.v1": { input: { limit?: number } | undefined; output: StartAnswer };
  "dashboard.team.list.v1": { input: Record<string, never> | undefined; output: TeamAnswer };
  "dashboard.layout.apply.v1": { input: { name?: string; items: unknown[]; customs?: Record<string, unknown> } & On; output: { queued: boolean; id?: string; note?: string } };
};

type Ctx = Pick<WorkerCtx, "cap" | "log">;
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const kept = async (ctx: Ctx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown } | undefined>("storage.kv", "get", { key }))?.value;
const keptDoc = async (ctx: Ctx, page: Page): Promise<Doc | null> => sanitizeDoc(await kept(ctx, pageKey(page.id)));
/** The dashboards there are, in their order, and the one in front. */
async function dashboards(ctx: Ctx): Promise<{ pages: Page[]; front: Page }> {
  const { pages } = readPages(await kept(ctx, PAGES_KEY));
  const front = pages.length > 1 ? pageById(pages, ((await kept(ctx, FRONT_KEY)) as { id?: string } | null | undefined)?.id) : undefined;
  return { pages, front: front ?? pages[0] };
}
/** For a request that waits until the Dashboard is open: the dashboard it names, or nothing, which is the one in front by then. */
async function meant(ctx: Ctx, input: On | undefined): Promise<{ page?: string; where: string }> {
  if (input?.dashboard === undefined) return { where: "the Dashboard" };
  const page = askedPage((await dashboards(ctx)).pages, input.dashboard);
  return { page: page.id, where: `the dashboard “${page.name}”` };
}
/** Widgets by the dashboard they stand on. One that is on none may still wait to be added: it goes with that request's dashboard. */
async function standing(ctx: Ctx, ids: readonly unknown[]): Promise<{ page?: Page; doc: Doc | null; ids: string[] }[]> {
  const { pages, front } = await dashboards(ctx), left = new Set(ids.filter((x): x is string => typeof x === "string")), out: { page?: Page; doc: Doc | null; ids: string[] }[] = [];
  for (const page of [front, ...pages.filter((p) => p !== front)]) {
    if (!left.size) break;
    const doc = await keptDoc(ctx, page), here = [...left].filter((id) => doc?.items.some((i) => i.id === id));
    if (here.length) out.push({ page, doc, ids: here });
    for (const id of here) left.delete(id);
  }
  for (const id of left) {
    const at = pageById(pages, ((await kept(ctx, INBOX_PREFIX + id)) as { page?: string } | null | undefined)?.page), same = out.find((o) => (at ? o.page === at : !o.page));
    if (same) same.ids.push(id); else out.push({ ...(at ? { page: at } : {}), doc: at ? await keptDoc(ctx, at) : null, ids: [id] });
  }
  return out;
}
/** Leave it for the Dashboard, for the page it is about when that is not simply the one in front. */
const queue = (ctx: Ctx, entry: Record<string, unknown>, page?: string) => ctx.cap("storage.kv", "set", { key: INBOX_PREFIX + String(entry.id), value: page ? { ...entry, page } : entry });
/** A widget as an undo names it: what the person or the Dashboard calls it. An app's own title is not known here. */
const called = (i: Instance, doc: Doc | null): string => {
  const name = i.title ?? (i.ref.t === "builtin" ? builtinSpec(i.ref.id)?.title : i.ref.t === "action" ? i.ref.label : i.ref.t === "custom" ? doc?.customs[i.ref.id]?.title : undefined);
  return name ? `“${name.length > 40 ? `${cut(name, 39).trimEnd()}…` : name}”` : "the widget";
};

/** Let go of what was taken off long ago, and of the oldest past `MAX_OFF`. Never fails the change that asked. */
async function tidyOff(ctx: Ctx): Promise<void> {
  try {
    const keys = (await ctx.cap<{ keys?: string[] } | undefined>("storage.kv", "list", { prefix: OFF_PREFIX }))?.keys ?? [];
    const at = await Promise.all(keys.map(async (key) => ({ key, at: (await ctx.cap<{ value?: OffTiles } | undefined>("storage.kv", "get", { key }))?.value?.at ?? 0 })));
    at.sort((a, b) => b.at - a.at);
    for (const [n, k] of at.entries()) if (n >= MAX_OFF || Date.now() - k.at > OFF_DAYS * 86_400_000) await ctx.cap("storage.kv", "delete", { key: k.key });
  } catch (e) { ctx.log("widgets taken off not tidied", String(e)); }
}

export default defineWorker<Omit<Actions, "dashboard.widgets.available.v1">>({
  async "dashboard.widget.add.v1"(input, ctx) {
    const r = queueSpec([], input), on = await meant(ctx, input);
    if (r.error || !r.entry) throw Object.assign(new Error(r.error ?? "That widget spec is not valid."), { code: "invalid_input" });
    await queue(ctx, r.entry, on.page);
    ctx.log("widget queued", String((r.entry as { id?: string }).id));
    return { queued: true, id: (r.entry as { id?: string }).id, note: `It appears on ${on.where} the next time the Dashboard is open.` };
  },

  // The Widget Gallery (shell) puts an app's widget, or a pinned action, on the Dashboard even when the Dashboard is closed.
  async "dashboard.tile.add.v1"(input, ctx) {
    const r = queueTile([], input), on = await meant(ctx, input);
    if (r.error || !r.entry) throw Object.assign(new Error(r.error ?? "That tile is not valid."), { code: "invalid_input" });
    await queue(ctx, r.entry, on.page);
    return { queued: true, id: (r.entry as { id?: string }).id, note: `It appears on ${on.where} the next time the Dashboard is open, unless the same one is there already.`,
      undo: { action: "dashboard.tile.remove.v1", input: { ids: [r.entry.id] }, title: "Take the widget off the Dashboard again" } };
  },

  // Any widget that is on the Dashboard, and the way back from the add above. Queued like it, because the open Dashboard is the only
  // writer of its own layout. What was there is kept first, so there is a way back for everything it took off.
  async "dashboard.tile.remove.v1"(input, ctx) {
    const groups = Array.isArray(input?.ids) ? await standing(ctx, input.ids) : [];
    // All of them are looked at before the first goes.
    const parts = (groups.length ? groups : [{ page: undefined, doc: null, ids: [] }]).map((g) => {
      const r = queueTileRemoval({ ids: g.ids }, g.doc);
      if (r.error || !r.entry) throw fail("invalid_input", r.error ?? "Those widgets are not valid.");
      return { ...g, entry: r.entry, off: tilesOff(g.doc, r.entry.untile as string[]).map((t) => (g.page ? { ...t, page: g.page.id } : t)) };
    });
    const id = String(parts[0].entry.id), tiles = parts.flatMap((p) => p.off);
    if (tiles.length) await ctx.cap("storage.kv", "set", { key: OFF_PREFIX + id, value: { at: Date.now(), tiles } satisfies OffTiles });
    for (const p of parts) await queue(ctx, p.entry, p.page?.id);
    if (tiles.length) await tidyOff(ctx);
    const only = tiles.length === 1 ? tiles[0] : undefined, doc = parts.find((p) => p.off.length)?.doc ?? null;
    return {
      queued: true, note: "They leave the Dashboard the next time it is open.",
      ...(tiles.length ? { undo: { action: "dashboard.tile.restore.v1", input: { removal: id }, title: only ? `Put ${called(only.item, doc)} back on the Dashboard` : `Put ${tiles.length} widgets back on the Dashboard` } } : {}),
    };
  },

  /** Another size or place for one widget. */
  async "dashboard.tile.update.v1"(input, ctx) {
    const [on] = await standing(ctx, [input?.id]), doc = on?.doc ?? null;
    const r = queueTileChange(input, doc);
    if (r.error || !r.entry) throw fail("invalid_input", r.error ?? "That change is not valid.");
    await queue(ctx, r.entry, on?.page?.id);
    const at = doc?.items.findIndex((i) => i.id === input.id) ?? -1, was = doc?.items[at];
    return {
      queued: true, note: `It changes the next time the Dashboard is open.${input.size && was?.ref.t !== "builtin" ? " A widget that does not come in that size keeps the one it has." : ""}`,
      ...(was ? { undo: { action: "dashboard.tile.update.v1", input: { id: was.id, ...(input.size !== undefined ? { size: was.size } : {}), ...(input.position !== undefined ? { position: at + 1 } : {}) }, title: `Put ${called(was, doc)} back as it was` } } : {}),
    };
  },

  /** The way back from taking widgets off: where they were, with their settings. */
  async "dashboard.tile.restore.v1"(input, ctx) {
    const id = typeof input?.removal === "string" && /^r_[\w-]{1,98}$/.test(input.removal) ? input.removal : "";
    if (!id) throw fail("invalid_input", 'Putting back needs "removal", from the undo of dashboard.tile.remove.v1.');
    const off = (await ctx.cap<{ value?: OffTiles | null } | undefined>("storage.kv", "get", { key: OFF_PREFIX + id }))?.value;
    if (!off || !Array.isArray(off.tiles) || Date.now() - off.at > OFF_DAYS * 86_400_000) throw fail("not_found", `What was taken off is no longer kept (${OFF_DAYS} days at most), so it can't be put back.`);
    for (const page of new Set(off.tiles.map((t) => t.page))) await queue(ctx, queueTileReturn({ at: off.at, tiles: off.tiles.filter((t) => t.page === page) }), page);
    return { queued: true, note: "They are back on the Dashboard the next time it is open." };
  },

  async "dashboard.widget.activity.v1"(input, ctx) {
    const r = await ctx.cap<unknown>("activity.read", "list", { limit: 200 });
    return activityWidget(r, typeof input?.limit === "number" ? input.limit : 5);
  },

  async "dashboard.launcher.links.v1"(_input, ctx) {
    const person = !ctx.task && (ctx.actor.kind === "user" || ctx.actor.kind === "system");
    if (!person) return linksFound([]);
    const { pages } = await dashboards(ctx);
    return linksFound(await Promise.all(pages.map((p) => keptDoc(ctx, p))), pages);
  },
  async "dashboard.widgets.list.v1"(input, ctx) {
    const { pages, front } = await dashboards(ctx), page = input?.dashboard === undefined ? front : askedPage(pages, input.dashboard);
    const doc = await keptDoc(ctx, page), brief = (p: Page) => ({ id: p.id, name: p.name });
    const widgets = (doc?.items ?? []).map((i) => ({
      id: i.id, size: i.size,
      title: i.title ?? (i.ref.t === "custom" ? doc!.customs[i.ref.id]?.title ?? "Widget" : i.ref.t === "builtin" ? i.ref.id : i.ref.t === "action" ? i.ref.label : `${i.ref.app}/${i.ref.widget}`),
      source: i.ref.t === "custom" ? `action ${doc!.customs[i.ref.id]?.source.action}` : i.ref.t === "builtin" ? "built in" : i.ref.t === "action" ? `pinned action ${i.ref.action}` : `${i.ref.app} widget ${i.ref.widget}`,
    }));
    const { part, left } = dashboardPartOf(doc);
    return { ...(pages.length > 1 ? { dashboard: brief(page), dashboards: pages.map(brief) } : {}), widgets, ...(part ? { layout: part } : {}), ...(left ? { customsLeftOut: left } : {}) };
  },

  async "dashboard.widgets.read.v1"(input, ctx) {
    const limit = startLimit(input);
    const cur = await ctx.cap<{ value?: unknown } | undefined>("storage.kv", "get", { key: START_KEY });
    const now = Date.now();
    const note = cur?.value;
    // Never used the Dashboard (no note): nothing to hand over and nothing to say.
    if (!(typeof note === "object" && note !== null && (note as { v?: unknown }).v === 1)) return { widgets: [] };
    // The layout says which widgets are still there and in what order, and whether Recent activity is one of them.
    const layoutDoc = await keptDoc(ctx, (await dashboards(ctx)).front);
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
    const r = queueLayout(input), on = await meant(ctx, input);
    if (r.error || !r.entry) throw Object.assign(new Error(r.error ?? "That layout is not valid."), { code: "invalid_input" });
    await queue(ctx, r.entry, on.page);
    return { queued: true, id: (r.entry as { id?: string }).id, note: "The Dashboard shows it the next time it is open." };
  },
});
