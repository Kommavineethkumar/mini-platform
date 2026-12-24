// The open session as one of the team's shared items (CONTRACT § 5, "Shared items"): Mini draws its discussion, who else has it
// open and "Hand to a teammate" over Creative. The discussion stays when the live session is over, so what came up later has a
// place. The key is the session's id in the list, which every teammate's Creative opens it by, as an invite link does (invite.ts).
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniShared, type SharedItem } from "@mini/sdk";
import { SESSION_ID, type SessionInfo } from "./model";

/** What is said when a teammate's session is not in this list. */
export const SHARED_GONE = "That session is not in this list any more. Someone may have removed it.";

/** `mini.shared`, when this Mini has it (an older shell's SDK and a test may not). */
const sharedApi = (): MiniShared | undefined => (mini as { shared?: MiniShared }).shared;

interface ListRow { id: string; value: SessionInfo; pending?: true }

/**
 * The session to name, or null: the one open on this screen, while the list the team shares has it. One on this device only, one
 * that was only opened by a hand-over, and one still on its way to the list are nobody else's to open. `taken` is the last one the
 * list was seen to have, so a rename on its way changes nothing.
 */
export function sharedSessionOf(row: ListRow | undefined, team: boolean, taken: { current: string | null }): SharedItem | null {
  if (!team || !row) return null;
  if (!row.pending) taken.current = row.id;
  else if (taken.current !== row.id) return null;
  return { key: row.id, title: row.value.title };
}

/**
 * This person changed the session on this screen by hand and it is saved: a line in the team's "What changed" list, after their
 * name. What was done, never what a card says. Nothing is sent for a session that is not one of the team's.
 */
export const sessionDid = (words: string): void => sharedApi()?.did?.(words);

/** Name the session on this screen, and hand on a teammate's (`onOpen`: null for a key that is no session's). */
export function useSharedSession(row: ListRow | undefined, team: boolean, onOpen: (session: string | null) => void): void {
  const taken = useRef<string | null>(null);
  const item = sharedSessionOf(row, team, taken);
  const key = item?.key, title = item?.title;
  useEffect(() => { sharedApi()?.show(key && title ? { key, title } : null); }, [key, title]);
  const open = useRef(onOpen); open.current = onOpen;
  // A key is a teammate's word: only one shaped like a session is looked up, and only in this workspace's list.
  useEffect(() => sharedApi()?.onOpen((k) => open.current(SESSION_ID.test(k) ? k : null)), []);
}
