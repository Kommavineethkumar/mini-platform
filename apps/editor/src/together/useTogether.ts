// Edit together (Labs, `labsTogether`), the Editor's half: nothing but the switch until it is on, then the desk (desk.ts), told which
// tab is in front. In a personal workspace there is nobody to edit with, so nothing of it shows.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import type { Desk, EditorHost } from "./desk";

/** The key of a shared text among Mini's shared items (model.ts, which is loaded with the switch). */
const KEY = "live:";
export interface Together {
  /** Set while the switch is on and the person is in a team workspace or project. */
  desk: Desk | null;
  /** The desk at any time, for what the Editor tells it: a tab closed, files moved. */
  now: RefObject<Desk>;
  /** Open what a teammate's link names. False when it is not one of these. */
  openShared(key: string): boolean;
}

/** `host`: read again at each use, so it always acts on the Editor as it is. */
export function useTogether(host: EditorHost, front: string | null): Together {
  const on = useLabSwitch("labsTogether");
  const now = useRef<Desk | null>(null), last = useRef(host), link = useRef<string | null>(null);
  last.current = host;
  const [team, setTeam] = useState(false);
  // What the More row and the welcome show is read as they are drawn.
  const [, draw] = useState(0);

  const openShared = useCallback((key: string) => {
    if (!key.startsWith(KEY)) return false;
    if (!labSwitchOn("labsTogether")) mini.ui.toast("To open this, turn on Edit together in Settings › Advanced › Labs");
    else if (now.current) now.current.openShared(key);
    else link.current = key;
    return true;
  }, []);

  useEffect(() => {
    if (!on) return;
    let live = true, off = () => {};
    void import("./desk").then(({ Desk }) => {
      if (!live) return;
      const h = () => last.current;
      const d = new Desk({
        view: () => h().view(), front: () => h().front(), state: (p) => h().state(p), change: (p, spec) => h().change(p, spec), tab: () => h().tab(), workspace: () => h().workspace(),
        open: (p) => h().open(p), addTab: (p, name, text) => h().addTab(p, name, text), show: (p) => h().show(p), closeTab: (p, ask) => h().closeTab(p, ask), keepTab: (p) => h().keepTab(p), saveCopy: (p) => h().saveCopy(p),
      });
      now.current = d;
      // The Editor itself is drawn again only for what it shows: the bar follows the people in the text by itself.
      const shown = () => JSON.stringify([d.snap.others, d.snap.bar?.id, d.snap.bar?.ended, d.snap.offer, !!d.snap.dialog]);
      let was = shown();
      off = d.subscribe(() => { setTeam(d.snap.team !== null); const is = shown(); if (is !== was) { was = is; draw((n) => n + 1); } });
      setTeam(d.snap.team !== null);
      if (link.current !== null) { const key = link.current; link.current = null; d.openShared(key); }
    }, () => { /* the next flip of the switch tries again */ });
    return () => {
      live = false; off();
      // Gone with the Editor, it can be gone on with; switched off, it is over for everyone.
      if (labSwitchOn("labsTogether")) now.current?.stop(); else void now.current?.quit();
      now.current = null; setTeam(false);
    };
  }, [on]);
  useLayoutEffect(() => { now.current?.frontChanged(); }, [front]);

  return { desk: team ? now.current : null, now, openShared };
}
