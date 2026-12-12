// Labs: X-ray, cut a site. The cut lists themselves, in a file of their own so the address field's mark can read them
// without loading the engine calls in xrayCuts.ts.
import { signal } from "@preact/signals";
import type { Cuts } from "./core/cuts";

/** Saved cuts, per page site. */
export const cuts = signal<Cuts>({});
/** Cuts made in private tabs: never saved. */
export const privateCuts = signal<Cuts>({});
/** Pages whose engine cannot cut sites (`unsupported`), by page id. */
export const cutUnsupported = signal<ReadonlySet<string>>(new Set());
/** Page sites whose cuts are paused (saved): their pages are told to block nothing, and the cut list stays. */
export const paused = signal<readonly string[]>([]);
/** Pauses made in private tabs: never saved. */
export const privatePaused = signal<readonly string[]>([]);
/** Sites cut on every site (saved), each moved here from one site's cuts on a press. */
export const everywhere = signal<readonly string[]>([]);
/** Sites cut on every site from a private tab: they hold in private tabs only, until the Browser closes. */
export const privateEverywhere = signal<readonly string[]>([]);
/** Per page site, sites cut on every site that its pages may still load from (saved), each let through on a press. */
export const letThrough = signal<Cuts>({});
/** Let through from private tabs: they hold in private tabs only, until the Browser closes. */
export const privateLetThrough = signal<Cuts>({});
/** Per tab, the requests to cut sites that didn't go through on its current page, as last read from the engine's counts
 *  (core/xrayStopped.ts), with the page site they were counted on. In memory only; gone when the tab closes. */
export const stopped = signal<Readonly<Record<string, { page: string; total: number }>>>({});
