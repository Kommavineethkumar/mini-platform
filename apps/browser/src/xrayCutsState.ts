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
