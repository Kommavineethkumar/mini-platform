// Labs: Pinch to shorten (`labsZoom`). The switch, followed live, and the chat's level. The pure part is zoom.ts.
import type { Condenser } from "@mini/kit";
import type { ZoomLevel } from "@mini/types";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Controller } from "./controller";
import { zoomOn } from "./zoomModel";

type MiniLike = { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown; condense?: Condenser };

/**
 * Who shortens the chat (null while the lab is off, in a test's fake controller, or with an older SDK), and the chat's level,
 * which starts in full for every chat that is opened.
 */
export function useChatZoom(c: Controller, chatId: string | undefined): { condenser: Condenser | null; level: ZoomLevel; setLevel(l: ZoomLevel): void } {
  const mini = (c as Partial<Controller>).mini as MiniLike | undefined;
  const [on, setOn] = useState(() => zoomOn(mini?.settings));
  const scope = useMemo(() => Symbol(), [mini, chatId, on]);
  const [picked, setPicked] = useState<{ scope: symbol; level: ZoomLevel }>();
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    setOn(zoomOn(mini.settings)); // a change between the first render and now
    const off = mini.on("settings", (v) => setOn(zoomOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  const condenser = on && mini?.condense && typeof mini.condense.text === "function" ? mini.condense : null;
  return { condenser, level: picked?.scope === scope ? picked.level : "full", setLevel: (level) => setPicked({ scope, level }) };
}
