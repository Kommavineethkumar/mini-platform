// A view said what the person made of something another app sent it (state/sentMade.ts): the person hears it once, with Open and the way back
// to where they were, and the ledger behind "where this went" (state/wentTo.ts, labs) learns the kind. The sending app is told nothing here.
import type { Made } from "@mini/types/made";
import { audienceContext } from "../state/audience";
import { handedOver, madeWords } from "../state/sentMade";
import { activeWorkspaceId, appById, dismissToast, openView, toast } from "../state/store";
import { recordMade } from "../state/wentTo";
import type { FrameCtx } from "./bridge";

export function onIntentMade(ctx: FrameCtx, msg: { sent: string; made: Made }): void {
  const h = handedOver(msg.sent, ctx.itemId, ctx.appId), m = msg.made;
  if (!h) return;
  if (h.from) h.went = recordMade({ from: h.from, ws: ctx.context?.workspace ?? activeWorkspaceId.peek(), to: h.app, back: h.back, made: m }, h.went) ?? h.went;
  if (h.notice !== undefined) dismissToast(h.notice);
  if (m.shown) return;
  const app = appById.peek().get(h.app)?.manifest.name, from = h.from ? appById.peek().get(h.from) : undefined;
  const { open } = m, back = h.back;
  const show = () => void openView({ appId: h.app, ...(open ? { viewId: open.view, params: open.params } : {}), placement: "beside" });
  const title = m.count || audienceContext.peek().presenting ? "" : m.title ?? h.title ?? "";
  h.notice = toast(`${madeWords(m)}${title ? `: ${title}` : ""}`, {
    icon: "check", private: true, from: app, source: { app: h.app, item: h.item }, action: "Open", onAction: show,
    ...(back && from?.enabled ? { second: { label: `Back to ${from.manifest.name}`, run: () => void openView({ appId: from.id, viewId: back.view, params: back.params, placement: "beside" }) } } : {}),
  });
}
