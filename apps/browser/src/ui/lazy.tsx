import { laterPart } from "@mini/kit";
import type { ComponentType } from "preact";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");

/**
 * Lazy-load a secondary Browser dialog or panel chunk on first open, as the kit's `laterPart` does: a later open draws it at once,
 * an open one keeps what was typed in it, and one that cannot be read says so with a button to try again.
 */
export function lazyModule<P extends object>(loader: () => Promise<ComponentType<P>>): ComponentType<P> {
  const Part = laterPart(loader);
  if (isTest) void Part.ready().catch(() => { /* the test that draws it sees why */ });
  return Part;
}
