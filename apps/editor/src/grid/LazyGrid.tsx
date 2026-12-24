import type { ComponentProps, ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Grid } from "./Grid";

type Props = ComponentProps<typeof Grid>;
let loaded: ComponentType<Props> | undefined;

/**
 * The grid, fetched with the first table. Not `lazyModule`: that one puts the panel in place anew the next time the app draws
 * after it loads, and a grid put in place anew would lose the cell being typed in. If it cannot be fetched the file opens as text.
 */
export function LazyGrid(props: Props) {
  const [Pane, setPane] = useState(() => loaded);
  const refuse = useRef(props.onRefuse); refuse.current = props.onRefuse;
  useEffect(() => {
    if (Pane) return;
    let here = true;
    import("./Grid").then((m) => { loaded = m.Grid; if (here) setPane(() => m.Grid); }, () => { if (here) refuse.current("The table view could not be loaded, so this file opens as text. Choose Table to try again."); });
    return () => { here = false; };
  }, []);
  return Pane ? <Pane {...props} /> : null;
}
