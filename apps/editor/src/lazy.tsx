import type { ComponentType } from "preact";
import { useState } from "preact/hooks";
import { Suspense, lazy } from "preact/compat";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");

export type LazyComponent<P extends object> = ComponentType<P> & { preload(): Promise<void> };

/**
 * Lazy-load a secondary Editor modal or panel chunk on first open.
 * Once loaded, the next time it is shown it bypasses Suspense.
 */
export function lazyModule<P extends object>(loader: () => Promise<ComponentType<P>>): LazyComponent<P> {
  let resolved: ComponentType<P> | undefined;
  let promise: Promise<{ default: ComponentType<P> }> | undefined;
  const load = () => (promise ??= loader().then((Comp) => {
    resolved = Comp;
    return { default: Comp };
  }));
  if (isTest) void load();
  const Lazy = lazy(load);
  const Wrapper = function LazyWrapper(props: P) {
    // Settled as it is first shown: going from the Suspense to the component itself later would start it again from nothing,
    // and what was typed in it would be gone with the Editor's next render.
    const [Comp] = useState(() => resolved);
    if (Comp) return <Comp {...props} />;
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  } as LazyComponent<P>;
  Wrapper.preload = () => load().then(() => undefined);
  return Wrapper;
}
