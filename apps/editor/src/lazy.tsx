import type { ComponentType } from "preact";
import { Suspense, lazy } from "preact/compat";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");

export type LazyComponent<P extends object> = ComponentType<P> & { preload(): Promise<void> };

/**
 * Lazy-load a secondary Editor modal or panel chunk on first open.
 * Once loaded, subsequent renders bypass Suspense directly.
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
    if (resolved) {
      const Comp = resolved;
      return <Comp {...props} />;
    }
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  } as LazyComponent<P>;
  Wrapper.preload = () => load().then(() => undefined);
  return Wrapper;
}
