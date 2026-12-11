import type { ComponentType } from "preact";
import { Suspense, lazy } from "preact/compat";
import { useRef } from "preact/hooks";

const isTest = Boolean((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test");

/**
 * Lazy-load a secondary Browser dialog or panel chunk on first open.
 * Once loaded, a later open renders the component directly, with no Suspense pass.
 *
 * Each mounted wrapper keeps the route it took on its first render. Switching an open one from the Suspense route
 * to the direct one changes the element type at that position, which unmounts the component and mounts a fresh
 * copy: the first open of a dialog lost what had been typed as soon as its parent rendered again.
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
    const Direct = useRef(resolved).current;
    if (Direct) return <Direct {...props} />;
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  };
}
