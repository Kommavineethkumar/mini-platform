// The release checklist on screen as one of the team's shared items (CONTRACT § 5, "Shared items"): Mini draws who else has it
// open, its discussion and "Hand to a teammate" over Release gates. The key is the milestone's id at the Portal, which every
// teammate's Check-ins opens it by. A checklist that is only this person's is never named.
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniShared, type SharedItem } from "@mini/sdk";

const PREFIX = "release:";
export const releaseKey = (milestone: string): string => `${PREFIX}${milestone}`;
/** The milestone a teammate's key names, or null when it names none. */
export const releaseOf = (key: string): string | null => key.startsWith(PREFIX) && key.length > PREFIX.length ? key.slice(PREFIX.length) : null;

/** `mini.shared`, when this Mini has it (an older shell's SDK and a test may not). */
export const sharedApi = (): MiniShared | undefined => { try { return (mini as { shared?: MiniShared }).shared; } catch { return undefined; } };

/** Names the release on this screen, and hands on the key of a teammate's. */
export function useShownRelease(item: SharedItem | null, onOpen: (key: string) => void): void {
  const key = item?.key, title = item?.title;
  useEffect(() => { sharedApi()?.show(key && title ? { key, title } : null); }, [key, title]);
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    const stop = sharedApi()?.onOpen(k => open.current(k));
    return () => { stop?.(); sharedApi()?.show(null); };
  }, []);
}
