// A save that could not reach Mini is made by itself once Mini answers again (the kit's whenBack), the same save Try again makes.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { notReached, whenBack } from "@mini/kit";

/** Whether a save that failed with `error` may be made again by itself. A new note that may have been made after all is not: it would be there twice. */
export const reachedNothing = (error: unknown, isNew: boolean): boolean => notReached(error) && !(isNew && (error as { code?: unknown }).code === "timeout");

/** `waiting`: the last save did not reach Mini and its words are still on the page. */
export function useSaveWhenBack(waiting: boolean, workspace: string | undefined, save: () => void): void {
  const now = useRef(save);
  now.current = save;
  useEffect(() => waiting ? whenBack(() => mini.kv.get("notes:reach", workspace), () => now.current(), (cb) => mini.onResync?.(cb)) : undefined, [waiting, workspace]);
}
