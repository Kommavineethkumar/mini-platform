import { laterPart } from "@mini/kit";
import type { ComponentType } from "preact";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");
const testPreloaders: Array<() => Promise<unknown>> = [];

export function preloadLazyModules(): Promise<unknown> {
  return Promise.all(testPreloaders.map((fn) => fn()));
}

/**
 * Lazy-load a secondary view/modal chunk on first render so initial chat boot stays lightweight, as the kit's `laterPart` does:
 * once loaded it is drawn at once, an open one keeps what was picked or typed in it, and one that cannot be read says so with a
 * button to try again.
 */
export function lazyModule<P extends object>(loader: () => Promise<ComponentType<P>>): ComponentType<P> {
  const Part = laterPart(loader);
  if (isTest) {
    testPreloaders.push(Part.ready);
    void Part.ready().catch(() => { /* the test that draws it sees why */ });
  }
  return Part;
}
