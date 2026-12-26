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
  const [setting, setSetting] = useState(() => ({ on: zoomOn(mini?.settings), generation: 0 }));
  const scope = useMemo(() => Symbol(), [mini, chatId, setting.generation]);
  const [picked, setPicked] = useState<{ scope: symbol; level: ZoomLevel }>();
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const sync = (v: Record<string, unknown> | undefined) => {
      const on = zoomOn(v);
      // Count every transition, even when Off and On are delivered before the next render.
      setSetting((prev) => prev.on === on ? prev : { on, generation: prev.generation + 1 });
    };
    sync(mini.settings); // a change between the first render and now
    const off = mini.on("settings", (v) => sync(v as Record<string, unknown>));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  const condenser = setting.on && mini?.condense && typeof mini.condense.text === "function" ? mini.condense : null;
  return { condenser, level: picked?.scope === scope ? picked.level : "full", setLevel: (level) => setPicked({ scope, level }) };
}
