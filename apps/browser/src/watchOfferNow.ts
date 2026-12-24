// The offer to watch the page in front, while one shows (watchOffer.ts). On its own, so that Main can draw the line without loading the
// rules and the page script behind it, which come with the page watcher.
import { signal } from "@preact/signals";
import type { WatchWhy } from "./core/watchOffer";

/** What the page watcher is handed. `words`: the phrase to wait for the end of, when the page has one (core/watchOffer.ts). */
export interface WatchAsk { tabId: string; url: string; title: string; why: WatchWhy; words?: string }
export interface WatchOfferNow extends WatchAsk { mark: string; workspace: string | undefined }
/** The line for the tab in front, or null. */
export const watchOffer = signal<WatchOfferNow | null>(null);
