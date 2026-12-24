// Where things went (labs.wentto; the ledger is state/wentTo.ts): the rows on a found thing in the launcher's Actions menu, and the answers to
// an app that asks about its own item (`mini.links`, CONTRACT § 3.8 "Went to"). An app gets names, a kind and a handle: never the ids or the
// address of what another app made. The handle opens it in the shell, only right after the person pressed something in that app.
import type { LinkAnswer } from "@mini/types/links";
import { type CrossHit, hitTarget } from "../state/crossSearch";
import { createCrossingGate } from "../state/seamsCrossed";
import { activeWorkspaceId, appById, openView } from "../state/store";
import { wentFrom, type Went } from "../state/wentTo";
import { type FrameCtx, post } from "./bridge";
import type { RowAction } from "./picker/Actions";

/** Its app is still here and on. */
const here = (w: Went) => appById.peek().get(w.to)?.enabled === true;
const nameOf = (w: Went) => appById.peek().get(w.to)?.manifest.name ?? "";
function open(w: Went): void { if (here(w)) openView({ appId: w.to, ...(w.view ? { viewId: w.view, params: w.params } : {}), placement: "beside" }); }

/** Kinds of rows that name one thing an app holds, by an id. */
const NAMED: ReadonlySet<string> = new Set(["note", "task", "event", "chat"]);
/** What a row says: "Open the task in Board" for a thing that was made there, "Open Flashcards, where this went" for the app alone. */
const says = (w: Went) => (w.kind && w.view ? `Open the ${w.kind} in ${nameOf(w)}` : `Open ${nameOf(w)}, where this went`);
/** The rows for a found thing, the latest first. */
export function wentRows(h: CrossHit | null | undefined, close: () => void): RowAction[] {
  if (!h?.ref || !NAMED.has(h.kind)) return [];
  return wentFrom(h.appId, h.workspace ?? activeWorkspaceId.peek(), [h.ref], true).filter(here).slice(0, 3).map((w, i) => ({
    id: `went:${i}`, title: says(w), icon: "beside", section: "went", run: () => { close(); open(w); },
  }));
}

/** The way back to a found thing, sent along so the app that gets it can say where it is from and open it (CONTRACT § 3.8). */
export function hitBack(h: CrossHit): { view: string; params: Record<string, unknown> } | null {
  if (!h.ref || !NAMED.has(h.kind) || !appById.peek().get(h.appId)?.manifest.views?.some((v) => v.id === "main")) return null;
  const at = hitTarget(h, () => false);
  return at?.appId === h.appId ? { view: "main", params: at.params } : null;
}

/** How often one pane is answered: an app asks when an item opens, not in a loop. */
const ASK_EVERY_MS = 200;
const MOST_HANDLES = 60;
const gate = createCrossingGate(ASK_EVERY_MS);
const given = new WeakMap<FrameCtx, Map<string, Went>>();

export function onLinksOf(ctx: FrameCtx, msg: { id: string; ids: string[] }, now = Date.now()): void {
  const went = gate(ctx.itemId, now) ? wentFrom(ctx.appId, ctx.context?.workspace ?? activeWorkspaceId.peek(), msg.ids, false).filter(here) : [];
  const mine = given.get(ctx) ?? new Map<string, Went>();
  given.set(ctx, mine);
  const links = went.map((w): LinkAnswer => {
    const handle = crypto.randomUUID();
    mine.set(handle, w);
    return { handle, app: nameOf(w), at: w.at, ...(w.kind ? { kind: w.kind } : {}) };
  });
  for (const k of [...mine.keys()].slice(0, Math.max(0, mine.size - MOST_HANDLES))) mine.delete(k);
  post(ctx, { type: "links.result", re: msg.id, links });
}

/** `pressed`: the browser says the person just pressed something in that pane (`pressedIn`). Anything else opens nothing. */
export function onLinkOpen(ctx: FrameCtx, handle: string, pressed: boolean): void {
  const w = pressed ? given.get(ctx)?.get(handle) : undefined;
  if (w) open(w);
}
