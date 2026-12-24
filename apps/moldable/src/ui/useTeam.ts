// The shared pages while the notebook is on screen: opened with it, followed, and left with it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { TeamAccess } from "../services";
import type { Rescued, TeamBook } from "../teamBook";

export interface Team {
  /** The team's name. */
  name: string;
  state: "opening" | "open" | "failed";
  book?: TeamBook;
  retry(): void;
}

/** `onRescued`: the person's own words that can no longer go into a shared page. */
export function useTeam(access: TeamAccess | undefined, onRescued: (words: Rescued[]) => void): Team | null {
  const [team, setTeam] = useState<{ key: string; name: string; state: Team["state"]; book?: TeamBook } | null>(() => {
    const at = access?.where();
    return at ? { ...at, state: "opening" } : null;
  });
  const [, redraw] = useState(0);
  const rescued = useRef(onRescued);
  rescued.current = onRescued;
  const start = useRef(() => {});
  useEffect(() => {
    if (!access) return;
    let now = 0, key: string | undefined, book: TeamBook | undefined;
    const give = (words: Rescued[]) => { if (words.length) rescued.current(words); };
    const leave = () => { const b = book; book = undefined; if (b) void b.close().then(give); };
    start.current = () => {
      const mine = ++now, at = access.where();
      leave();
      key = at?.key;
      setTeam(at ? { ...at, state: "opening" } : null);
      if (!at) return;
      access.open().then((b) => {
        if (mine !== now) { void b.close(); return; }
        book = b;
        b.onChange(() => { give(b.takeRescued()); redraw((n) => n + 1); });
        give(b.takeRescued());
        setTeam({ ...at, state: "open", book: b });
      }, () => { if (mine === now) setTeam({ ...at, state: "failed" }); });
    };
    start.current();
    // Another role in the same team is the room's to follow; another team is another room.
    const off = access.onWhere(() => { if (access.where()?.key !== key) start.current(); });
    // Closing the window leaves no time for the wait before a save.
    const save = () => { void book?.flush(); };
    window.addEventListener("pagehide", save);
    return () => { off(); window.removeEventListener("pagehide", save); now++; leave(); };
  }, [access]);
  return team && { name: team.name, state: team.state, book: team.book, retry: () => start.current() };
}
