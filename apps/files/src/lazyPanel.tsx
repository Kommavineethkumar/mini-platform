import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";

/**
 * A dialog or sheet whose code is fetched when it is first opened, so Files does not start with it. Nothing shows for the moment
 * that takes; after that it opens at once.
 */
export function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let ready: ComponentType<P> | undefined;
  return function LazyPanel(props: P) {
    const [Panel, setPanel] = useState(() => ready);
    useEffect(() => {
      if (Panel) return;
      let live = true;
      load().then((loaded) => { ready = loaded; if (live) setPanel(() => loaded); }, () => {});
      return () => { live = false; };
    }, [Panel]);
    return Panel ? <Panel {...props} /> : null;
  };
}
