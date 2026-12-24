import type { ComponentProps, ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PartsList } from "./PartsList";

type Props = ComponentProps<typeof PartsList>;
let loaded: ComponentType<Props> | undefined;

/**
 * The list, fetched when it is first opened. Not `lazyModule`: that one puts the panel in place anew the next time the app
 * draws after it loads, and the list would forget what was typed and where the person was.
 */
export function LazyParts(props: Props) {
  const [Panel, setPanel] = useState(() => loaded);
  const close = useRef(props.onClose); close.current = props.onClose;
  useEffect(() => {
    if (Panel) return;
    let here = true;
    import("./PartsList").then((m) => { loaded = m.PartsList; if (here) setPanel(() => m.PartsList); }, () => { if (here) close.current(); });
    return () => { here = false; };
  }, []);
  return Panel ? <Panel {...props} /> : null;
}
