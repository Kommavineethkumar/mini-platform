// A room of the team while its surface is on screen (the notebook's shared pages, what is pinned to one, the shared views, what is in one): opened with it, followed, and left
// with it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { TeamAccess } from "../services";
import type { Rescued, TeamBook } from "../teamBook";
import type { TeamPins } from "../teamPins";
import type { TeamValue } from "../teamValue";
import type { TeamViews } from "../teamViews";

export interface TeamRoom<B> {
  /** The team's name. */
  name: string;
  state: "opening" | "open" | "failed";
  book?: B;
  retry(): void;
}
export type Team = TeamRoom<TeamBook>;

/** `heard`: called with the room once it is open and after each change in it. `leave`: closes it. */
function useTeamRoom<B extends { onChange(f: () => void): () => void; flush?(): unknown }>(access: TeamAccess | undefined, open: (a: TeamAccess) => Promise<B>, leave: (b: B) => void, heard?: (b: B) => void): TeamRoom<B> | null {
  const [team, setTeam] = useState<{ key: string; name: string; state: Team["state"]; book?: B } | null>(() => {
    const at = access?.where();
    return at ? { ...at, state: "opening" } : null;
  });
  const [, redraw] = useState(0);
  const on = useRef({ open, leave, heard });
  on.current = { open, leave, heard };
  const start = useRef(() => {});
  useEffect(() => {
    if (!access) return;
    let now = 0, key: string | undefined, book: B | undefined;
    const close = () => { const b = book; book = undefined; if (b) on.current.leave(b); };
    start.current = () => {
      const mine = ++now, at = access.where();
      close();
      key = at?.key;
      setTeam(at ? { ...at, state: "opening" } : null);
      if (!at) return;
      on.current.open(access).then((b) => {
        if (mine !== now) { on.current.leave(b); return; }
        book = b;
        b.onChange(() => { on.current.heard?.(b); redraw((n) => n + 1); });
        on.current.heard?.(b);
        setTeam({ ...at, state: "open", book: b });
      }, () => { if (mine === now) setTeam({ ...at, state: "failed" }); });
    };
    start.current();
    // Another role in the same team is the room's to follow; another team is another room.
    const off = access.onWhere(() => { if (access.where()?.key !== key) start.current(); });
    // Closing the window leaves no time for the wait before a save.
    const save = () => { void book?.flush?.(); };
    window.addEventListener("pagehide", save);
    return () => { off(); window.removeEventListener("pagehide", save); now++; close(); };
  }, [access]);
  return team && { name: team.name, state: team.state, book: team.book, retry: () => start.current() };
}

/** The shared pages. `onRescued`: the person's own words that can no longer go into a shared page. */
export function useTeam(access: TeamAccess | undefined, onRescued: (words: Rescued[]) => void): Team | null {
  const give = (words: Rescued[]) => { if (words.length) onRescued(words); };
  return useTeamRoom(access, (a) => a.open(), (b) => void b.close().then(give), (b) => give(b.takeRescued()));
}

export const useTeamViews = (access: TeamAccess | undefined): TeamRoom<TeamViews> | null => useTeamRoom(access, (a) => a.openViews(), (b) => b.close());

/** What the team put in the shared view with this key, while that view is open. */
export const useTeamValue = (access: TeamAccess | undefined, viewKey: string): TeamRoom<TeamValue> | null => useTeamRoom(access, (a) => a.openValue(viewKey), (b) => b.close());

/** The pinned results, while a shared page is on screen. */
export const useTeamPins = (access: TeamAccess | undefined): TeamRoom<TeamPins> | null => useTeamRoom(access, (a) => a.openPins(), (b) => b.close());
