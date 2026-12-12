import type { ComponentType } from "preact";
import { Suspense, lazy } from "preact/compat";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");
const testPreloaders: Array<() => Promise<unknown>> = [];

export function preloadLazyModules(): Promise<unknown> {
  return Promise.all(testPreloaders.map((fn) => fn()));
}

/**
 * Lazy-load a secondary view/modal chunk on first render so initial chat boot stays lightweight.
 * Once loaded, subsequent renders bypass Suspense directly.
 */
export function lazyModule<P extends object>(loader: () => Promise<ComponentType<P>>): ComponentType<P> {
  let resolved: ComponentType<P> | undefined;
  let promise: Promise<{ default: ComponentType<P> }> | undefined;
  const load = () => (promise ??= loader().then((Comp) => {
    resolved = Comp;
    return { default: Comp };
  }));
  if (isTest) {
    testPreloaders.push(load);
    void load();
  }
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
