import type { ComponentType } from "preact";
import { Suspense, lazy } from "preact/compat";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");

/**
 * Lazy-load a secondary Browser dialog or panel chunk on first open.
 * Once loaded, subsequent renders bypass Suspense directly.
 */
export function lazyModule<P extends object>(loader: () => Promise<ComponentType<P>>): ComponentType<P> {
  let resolved: ComponentType<P> | undefined;
  let promise: Promise<{ default: ComponentType<P> }> | undefined;
  const load = () => (promise ??= loader().then((Comp) => {
    resolved = Comp;
    return { default: Comp };
  }));
  if (isTest) void load();
  const Lazy = lazy(load);
  return function LazyWrapper(props: P) {
    if (resolved) {
      const Comp = resolved;
      return <Comp {...props} />;
    }
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  };
}
