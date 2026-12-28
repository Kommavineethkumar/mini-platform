import { laterPart } from "@mini/kit";
import type { ComponentType } from "preact";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");

export type LazyComponent<P extends object> = ComponentType<P> & { preload(): Promise<void> };

/**
 * Lazy-load a secondary Editor modal or panel chunk on first open, as the kit's `laterPart` does: the next time it is shown it is
 * drawn at once, an open one keeps what was typed in it, and one that cannot be read says so with a button to try again.
 */
export function lazyModule<P extends object>(loader: () => Promise<ComponentType<P>>): LazyComponent<P> {
  const Part = laterPart(loader);
  if (isTest) void Part.ready().catch(() => { /* the test that draws it sees why */ });
  return Object.assign(Part, { preload: Part.ready });
}
