// Find a file you half remember (Labs, `labsFinder`): one row in the folder's More menu, a link where the list's own search found
// nothing, and the panel both open in place of the file list. With the switch off nothing is read and none of them exists.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { LinkButton } from "@mini/kit";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import type { Asked } from "./kept";
import type { Look } from "./look";
import type { SortBy } from "./model";
import type { FinderHost } from "./FinderPanel";

const FinderPanel = lazyPanel(() => import("./FinderPanel").then((m) => m.FinderPanel));
export const FINDER_KEY = "labsFinder";

export interface FinderNeeds {
  folder: string;
  workspace: string | undefined;
  narrow: boolean;
  /** Narrow, and the file covers the list. */
  covered: boolean;
  /** The open file. */
  selection: string | null;
  /** The open folder's own list: a new one each time it was read, as when something in it changed. */
  listed: unknown;
  /** Another panel took the list's place. */
  taken: boolean;
  /** Show the list's side again, and close what else stands there. */
  makeRoom: () => void;
  /** Edits that are not saved: then moving through the results opens nothing. */
  unsaved: () => boolean;
  /** Open a file here, at `words` when they are in its text. */
  open: (path: string, words?: string) => void;
  /** Go to the file's own folder, with the file chosen in the list. */
  show: (path: string) => void;
}
/** One workspace's search, kept while Files is open: closing the panel loses nothing. */
export interface Held extends Asked { workspace: string | undefined; /** The folder the panel was opened in, and the one it looks in. */ folder: string; root: string; sort: SortBy; cursor?: string; look?: Look }

export interface Finder {
  rows: MoreRow[];
  panel: ComponentChildren;
  /** Under "No matches" of the list's own search. */
  offer: (text: string) => ComponentChildren;
  /** Give the list its place back. True when the panel was open. */
  leave: () => boolean;
  /** A search that was kept, asked again (start/). */
  again: (asked: Asked & { root: string }) => void;
}

export function useFinder(needs: FinderNeeds): Finder {
  const on = useLabSwitch(FINDER_KEY);
  const { folder, workspace, taken } = needs;
  const here = JSON.stringify([workspace, folder]);
  const [shown, setShown] = useState<{ at: string; turn: number }>();
  const held = useRef<Held>();
  /** The folder "Show in its folder" led to: opened from there, the same search is still on. */
  const sent = useRef<string>();
  const now = useRef(needs);
  now.current = needs;
  const open = on && !taken && shown?.at === here && held.current?.workspace === workspace;

  // Another folder, another panel, or the switch: the list has its place back.
  useEffect(() => { if (shown && (shown.at !== here || taken)) setShown(undefined); }, [here, shown, taken]);
  const forget = () => { held.current?.look?.dispose(); held.current = undefined; };
  useEffect(() => { if (!on) { setShown(undefined); forget(); } }, [on]);
  useEffect(() => { if (held.current && held.current.workspace !== workspace) forget(); }, [workspace]);
  useEffect(() => forget, []);

  // Back from a file in a narrow pane: to the results that opened it.
  const wasCovered = useRef(needs.covered);
  useLayoutEffect(() => {
    if (open && wasCovered.current && !needs.covered) document.querySelector<HTMLElement>(".finder [role=\"listbox\"], .finder input")?.focus({ preventScroll: true });
    wasCovered.current = needs.covered;
  }, [needs.covered]);

  const isOpen = useRef(false);
  isOpen.current = !!open;
  const [leave] = useState(() => () => { if (isOpen.current) setShown(undefined); return isOpen.current; });
  const turns = useRef(0);
  if (!on) return { rows: [], panel: null, offer: () => null, leave, again: () => {} };

  const start = (text?: string) => {
    const old = held.current, same = old && old.workspace === workspace && (old.folder === folder || sent.current === folder) ? old : undefined;
    // The listing is kept even when the question is a new one.
    const keep = old && old.workspace === workspace ? { look: old.look, sort: old.sort } : { sort: "date" as const };
    held.current = same && text === undefined ? { ...same, folder } : { workspace, folder, root: folder, text: text ?? "", kinds: [], ...keep };
    sent.current = undefined;
    needs.makeRoom();
    setShown({ at: here, turn: ++turns.current });
  };
  const host: FinderHost | undefined = open && held.current ? {
    held: held.current, folder, listed: needs.listed, narrow: needs.narrow, covered: needs.covered, selection: needs.selection, unsaved: () => now.current.unsaved(),
    open: (path, words) => now.current.open(path, words),
    show: (path) => { sent.current = path.split("/").slice(0, -1).join("/"); setShown(undefined); now.current.show(path); },
    close: () => {
      setShown(undefined);
      setTimeout(() => document.querySelector<HTMLElement>('.files [aria-haspopup="menu"][aria-label="More"]')?.focus({ preventScroll: true }), 0);
    },
    here: () => { if (workspace !== mini.context?.workspace) throw new Error("The workspace changed. Open this again from the folder you want."); },
  } : undefined;
  return {
    leave,
    again: ({ text, kinds, when, size, root }) => {
      const old = held.current?.workspace === workspace ? held.current : undefined;
      held.current = { workspace, folder, root, text, kinds, ...(when ? { when } : {}), ...(size ? { size } : {}), sort: old?.sort ?? "date", look: old?.look };
      needs.makeRoom();
      setShown({ at: here, turn: ++turns.current });
    },
    rows: [{ key: "finder", label: "Find a file…", icon: "search", onSelect: () => start() }],
    offer: (text) => <LinkButton onClick={() => start(text)}>More ways to find</LinkButton>,
    panel: host && <FinderPanel key={`${workspace}:${shown?.turn}`} host={host} />,
  };
}
