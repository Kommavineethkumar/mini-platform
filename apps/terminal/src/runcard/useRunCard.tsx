// Labs: A card for the last command. App.tsx calls `useRunCard` once: `press` answers a press on the status pill, `row` is the row of
// More, `card` is the card while it is open (RunCard.tsx, loaded on the first press). Off, nothing is loaded, read or shown.
//
// The card is about one run. It stays while that run goes on and ends; when another command starts in the session, or another session
// comes to the front, it closes, so its buttons never act on something else than what it shows.
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CmdRun } from "../cmdStatus";
import { copyToClipboard, type LiveSession } from "../live";
import type { TermSettings } from "../settings";
import type { Apps, Run, Tools } from "./parts";

const NOTES_APP = "dev.mini.notes", TABLES_APP = "dev.mini.tables", CREATE_FILE = "files.create.v1";
/** The card waits this long at most to hear which apps are here. On a busy computer it opens without them, and their buttons come after. */
const APPS_WAIT = 800;
const NO_APPS: Apps = { files: false, tables: false, notes: false };
let Card: typeof import("./RunCard").RunCard | null = null;

export interface RunCardDeps {
  settings(): TermSettings;
  /** The pane with the keyboard, and how its last command went (the status pill's own record). */
  activeId: string | null;
  run: CmdRun | undefined;
  now: number;
  session(id: string): LiveSession | undefined;
  /** Run the last command again, and ask the Agent about it (lastActions.ts). */
  again(id: string): void;
  ask(id: string): void;
  /** Scroll to where the last command started. */
  showStart(): void;
}

export interface RunCardApp {
  on: boolean;
  open: boolean;
  /** The pill was pressed. False while the lab is off: the pill does what it always did. */
  press(anchor: Element): boolean;
  /** The row of More, or null while the lab is off or no command has run. */
  row(close: () => void): JSX.Element | null;
  card: JSX.Element | null;
  /** Settings may have changed. */
  refresh(): void;
}

/** Which of the apps the card hands things to are here and turned on. None when Mini does not say. */
async function appsHere(): Promise<Apps> {
  const list = await mini.actions.list({ ids: [CREATE_FILE], apps: [TABLES_APP, NOTES_APP] }).catch(() => []) as { id?: unknown; appId?: unknown }[];
  const has = (test: (a: { id?: unknown; appId?: unknown }) => boolean) => Array.isArray(list) && list.some((a) => !!a && test(a));
  return { files: has((a) => a.id === CREATE_FILE), tables: has((a) => a.appId === TABLES_APP), notes: has((a) => a.appId === NOTES_APP) };
}

export function useRunCard(d: RunCardDeps): RunCardApp {
  const [on, setOn] = useState(() => d.settings().labsRunCard);
  const [open, setOpen] = useState<{ id: string; n: number; x: number; y: number; apps: Apps } | null>(null);
  const now = useRef(d);
  now.current = d;
  const refresh = useCallback(() => setOn(now.current.settings().labsRunCard), []);

  const session = open ? d.session(open.id) : undefined, last = session?.last.entry;
  const entry = open && last?.n === open.n ? last : null;
  const lost = !!open && (!on || open.id !== d.activeId || !entry);
  const close = useCallback((focus = true) => {
    setOpen(null);
    // After the popover has given the keyboard back to the pill it came from.
    if (focus) setTimeout(() => { const id = now.current.activeId; if (id) now.current.session(id)?.focus(); }, 0);
  }, []);
  useEffect(() => { if (lost) close(); }, [lost, close]);

  const show = async (at: { x: number; y: number }) => {
    const id = now.current.activeId, n = id ? now.current.session(id)?.last.entry?.n : undefined;
    if (!id || n === undefined) { mini.ui.toast("Run a command first"); return; }
    try {
      const here = appsHere();
      const [m, apps] = await Promise.all([import("./RunCard"), Promise.race([here, new Promise<null>((ok) => { setTimeout(() => ok(null), APPS_WAIT); })])]);
      Card = m.RunCard;
      if (now.current.activeId !== id || now.current.session(id)?.last.entry?.n !== n || !now.current.settings().labsRunCard) return;
      setOpen({ id, n, ...at, apps: apps ?? NO_APPS });
      if (!apps) void here.then((late) => setOpen((was) => (was && was.id === id && was.n === n ? { ...was, apps: late } : was)));
    } catch { mini.ui.toastError("Could not open the card. Try again."); }
  };
  const under = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };

  const tools = useMemo((): Tools => ({
    close: () => close(),
    copy: async (text, said) => { if (await copyToClipboard(text)) mini.ui.toast(said); else mini.ui.toastError("Could not copy"); },
    toast: (text) => mini.ui.toast(text),
  }), [close]);
  // Read once when the card opens, and once more when the command it is about ends.
  const running = entry?.running ?? false;
  const run = useMemo((): Run | null => (open && entry && session
    ? { entry, apps: open.apps, output: running ? null : session.last.output(entry), lines: running ? null : session.last.lines(entry, true) } : null), [open, entry, running]);

  return {
    on, refresh, open: !!open && !lost,
    press: (anchor) => { if (!on) return false; void show(under(anchor)); return true; },
    row: (shut) => {
      if (!on || !d.activeId || !d.session(d.activeId)?.last.entry) return null;
      return <MenuItem icon="info" onClick={() => {
        // From where the pill is, also when More opened this.
        const pill = document.querySelector(".term .cmdpill") ?? document.querySelector('.term .acts [aria-haspopup="menu"]');
        shut();
        void show(pill ? under(pill) : { x: window.innerWidth, y: 40 });
      }}>About the last command…</MenuItem>;
    },
    card: !open || lost || !run || !Card ? null : (
      <Card key={`${open.id}/${open.n}`} x={open.x} y={open.y} run={run} now={d.now} cover={!!session?.covering} tools={tools}
        onAgain={() => { close(); d.again(open.id); }} onAsk={() => { close(false); d.ask(open.id); }} onShowStart={() => { close(); d.showStart(); }}
        onNote={(note) => {
          close(false);
          mini.ui.openView({ app: NOTES_APP, view: "capture", slot: "pane", params: { capture: { ...note, app: "Terminal", prefer: "page" } } });
        }} />
    ),
  };
}
