// Kin (ROOMS-SPEC 3.8, "the shell writes `opened` for an entry opened from another entry's link"): a link another app hands
// the Browser (`open.url`) names the row it was followed from, so a tab opened from a Terminal session, a pinned PDF in the
// Reader or a pinned file in the Editor reads "Opened from …" and sits on that row's thread.
//
// The sender names only its own row id (`data.kinFrom`). Who sent it comes from Mini, never from the data: the host stamps the
// intent's `from` (crates/mini-host/src/intents.rs), and `kinSourceOf` reads the two together. The tab keeps the link
// (`Tab.openedBy`) and publishes it as an `opened` link, ids only, never on a private or agent tab and never naming the
// Browser itself (a tab opened from another tab already says so through its opener). It only shows.
import { kinSourceOf, type KinLink } from "@mini/types";
import type { Tab } from "./types";

/** The row a tab was opened from in another app: that app's id and the row's own sidebar id. */
export interface OpenedBy { appId: string; id: string }

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

/** A kept `openedBy` read back from storage: both ids present and within the contract's size, nothing else trusted. */
export const isOpenedBy = (v: unknown): v is OpenedBy => {
  const r = rec(v);
  return !!r && Object.keys(r).length === 2 && typeof r.appId === "string" && !!r.appId.trim() && typeof r.id === "string" && !!r.id.trim()
    && r.appId.length <= 200 && r.id.length <= 200;
};

/**
 * The row an `open.url` hand-off names, or undefined: only from an intent the host stamped with its sender, only an id the
 * sidebar contract takes, never one claiming to be the Browser's own (`selfAppId`). Pure.
 */
export function openedByOf(intent: unknown, selfAppId: string): OpenedBy | undefined {
  const i = rec(intent);
  if (i?.intent !== "open.url") return undefined;
  const link = kinSourceOf({ intent: i.intent, data: i.data, from: i.from });
  return link?.appId && link.appId !== selfAppId ? { appId: link.appId, id: link.id } : undefined;
}

/** The `opened` link a tab publishes for the row in another app it came from: never on a private or agent tab. */
export function openedByLinkOf(t: Pick<Tab, "openedBy" | "private" | "agent">): KinLink | undefined {
  const o = !t.private && !t.agent ? t.openedBy : undefined;
  return o && isOpenedBy(o) ? { rel: "opened", id: o.id, appId: o.appId } : undefined;
}
