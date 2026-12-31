// An article's address, copied, opened or sent on, and what is said of it. The same words wherever it is pressed.
import { mini } from "@mini/sdk";
import { sendTitle, sendTo } from "@mini/sdk/sendTo";
import { openAddress } from "../api";
import type { Store } from "./store";

export async function copyLink(store: Store, url: string): Promise<void> {
  try { await navigator.clipboard.writeText(url); store.toast({ text: "Link copied." }); } catch { store.toast({ text: "Could not copy the link.", kind: "danger", icon: "warn" }); }
}
export const openPage = (store: Store, url: string): Promise<void> => openAddress(url).catch((e) => store.failed("Could not open the page.", e));
/** "Send to…": the app is the person's to pick, such as QR codes, to open the page on a phone. Nothing leaves before they do. */
export const sendLink = (store: Store, { url, title }: { url: string; title: string }): Promise<boolean> =>
  sendTo({ intents: mini.intents, ui: { toastError: (text) => store.toast({ text, kind: "danger", icon: "warn" }) } }, { intent: "share.url", choose: true, data: { url, title: sendTitle(title) } });
