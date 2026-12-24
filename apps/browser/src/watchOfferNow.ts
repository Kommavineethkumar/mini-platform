// The offer to watch the page in front, while one shows (watchOffer.ts). On its own, so that Main can draw the line without loading the
// rules and the page script behind it, which come with the page watcher.
import { signal } from "@preact/signals";
import type { WatchWhy } from "./core/watchOffer";

export interface WatchAsk { tabId: string; url: string; title: string; profile?: string; why: WatchWhy }
export interface WatchOfferNow extends WatchAsk { mark: string; workspace: string | undefined }
/** The line for the tab in front, or null. */
export const watchOffer = signal<WatchOfferNow | null>(null);
