// Beside the list for one of the person's own widgets: its card as the top bar opens it, with its rows, buttons and box, so the small
// thing they came for is done from here (frame/TopbarPeek.tsx draws it, at the level the sidebar would show it). The host is told that
// it is on screen once the selection has rested on the row, only while the detail side is drawn, and no longer when it goes.
import { useEffect, useRef, useState } from "preact/hooks";
import type { SidebarWidget } from "../../state/widgetsModel";
import { unwatchWidgets, watchWidgets } from "../../state/widgets";
import { PeekBody } from "../TopbarPeek";
import { drawn } from "./Peek";
import { PEEK_REST_MS } from "./peekRead";

const HOLDER = "palette";

/** Give it the row's id as its key. */
export function WidgetBeside({ w, onClose }: { w: SidebarWidget; onClose: () => void }) {
  const here = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      if (!drawn(here.current?.closest<HTMLElement>(".pal-detail"))) return;
      setOn(true);
      void watchWidgets(HOLDER, [{ app: w.app, widget: w.widget, input: w.input }]);
    }, PEEK_REST_MS);
    return () => { clearTimeout(t); void unwatchWidgets(HOLDER); };
  }, []);
  return <div ref={here} data-testid="palette-widget">{on && <PeekBody w={w} beside onClose={onClose} />}</div>;
}
