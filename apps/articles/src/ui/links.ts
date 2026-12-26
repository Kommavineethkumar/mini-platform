// An article's address, copied or opened, and what is said of it. The same words wherever it is pressed.
import { openAddress } from "../api";
import { mini } from "@mini/sdk";
import { sendBack, sendTitle, sendTo } from "@mini/sdk/sendTo";
import type { Store } from "./store";

/** "Send to…": the article's address and name, to an app the person picks. `back` opens it here again. */
export const sendLink = (a: { url: string; title: string }, back?: Record<string, unknown>): Promise<boolean> =>
  sendTo(mini, { intent: "share.url", choose: true, data: { url: a.url, title: sendTitle(a.title), ...sendBack(back && { view: "main", params: back }) } });

export async function copyLink(store: Store, url: string): Promise<void> {
  try { await navigator.clipboard.writeText(url); store.toast({ text: "Link copied." }); } catch { store.toast({ text: "Could not copy the link.", kind: "danger", icon: "warn" }); }
}
export const openPage = (store: Store, url: string): Promise<void> => openAddress(url).catch((e) => store.failed("Could not open the page.", e));
