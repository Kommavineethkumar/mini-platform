// An article's address, copied or opened, and what is said of it. The same words wherever it is pressed.
import { openAddress } from "../api";
import type { Store } from "./store";

export async function copyLink(store: Store, url: string): Promise<void> {
  try { await navigator.clipboard.writeText(url); store.toast({ text: "Link copied." }); } catch { store.toast({ text: "Could not copy the link.", kind: "danger", icon: "warn" }); }
}
export const openPage = (store: Store, url: string): Promise<void> => openAddress(url).catch((e) => store.failed("Could not open the page.", e));
