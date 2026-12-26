// What to do with the cards picked on the board (picked.ts): one quiet bar under it, there only while cards are picked.
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, MenuItem, MenuSep, Popover, listStep } from "@mini/kit";
import { TASK_ICON } from "./addToTask";
import { TAKE_CARDS } from "./carry";
import type { CopyTarget } from "./copyCards";
import { KIND_ICON, lastDay, LABEL_ICON, LABEL_TEXT, LABELS, LANE_ICON, votesLeftText, type Label } from "./model";
import { cardsText, pickedSaid } from "./picked";
import "./picked.css";

const MENU_WIDTH = 200, SESSIONS_WIDTH = 280, TAKE_WIDTH = 232;
/** What the selected cards become: stickies on a board, slides there, a page in Notes, a draft chat with the Agent, or a list for any other app. */
export type SendPicked = "board" | "slides" | "note" | "agent" | "app";
export const COPY_TO = "Copy to another session";
const COPIED_MS = 1500;

/**
 * How many of the bar's steps wait under More while the bar is too short for what it holds: none, then two and
 * on by one (More takes the place of one itself), the first step always in sight. The next number to try, or the same when it fits.
 */
export function nextFold(fold: number, steps: number, over: boolean): number {
  if (!over || steps < 3) return fold;
  return Math.min(steps - 1, fold === 0 ? 2 : fold + 1);
}

/** Folds what does not fit in the bar's one line; measured before the screen is painted, and again when its room changes. */
function useFold(bar: { current: HTMLElement | null }, steps: number, now: string): number {
  const [fold, setFold] = useState(0);
  const over = () => { const el = bar.current; return !!el && el.scrollWidth > el.clientWidth + 1; };
  useLayoutEffect(() => { setFold((f) => nextFold(f, steps, over())); }, [fold, steps, now]);
  useLayoutEffect(() => {
    const el = bar.current, room = el?.parentElement;
    if (!el || !room || typeof ResizeObserver !== "function") return;
    let width = room.clientWidth;
    // More room: everything gets another chance. The bar alone got shorter: one more step waits.
    const ro = new ResizeObserver(() => {
      if (room.clientWidth !== width) { width = room.clientWidth; setFold(0); } else setFold((f) => nextFold(f, steps, over()));
    });
    ro.observe(room);
    ro.observe(el);
    return () => ro.disconnect();
  }, [steps]);
  return Math.min(fold, Math.max(0, steps - 1));
}

export function PickedBar({ count, lanes, readonly, sessions = [], voted, left, onMove, onCopyTo, onTake, onLabel, onSend, onTasks, onVote, onCopy, onDelete, onClear }: {
  count: number;
  /** Where they can go: the lanes that not all of them are in already. */
  lanes: readonly { value: string; label: string }[];
  readonly: boolean;
  /** The other sessions the cards can be copied to; the row that opens them is left out while there is none. */
  sessions?: readonly CopyTarget[];
  onMove: (lane: string) => void;
  onCopyTo?: (to: CopyTarget) => void;
  /** Take to another project (Labs, carry.ts); absent while the lab is off. */
  onTake?: () => void;
  onLabel: (label: Label | null) => void;
  /** Where the cards can be sent as a list; absent while the session may not be copied out of. */
  onSend?: (to: SendPicked) => void;
  /** Make tasks: the sheet What next opens, with these cards (MakeTasks.tsx). */
  onTasks?: () => void;
  /** This person has voted for every selected card, so Vote takes the votes back; and how many votes they have left, null for no limit. */
  voted: boolean; left: number | null;
  onVote: () => void;
  /** Settles true once the words are on the clipboard. */
  onCopy: () => Promise<boolean>;
  onDelete: () => void;
  onClear: () => void;
}) {
  const [menu, setMenu] = useState<{ of: "move" | "label" | "sessions" | "send" | "more"; /** The label choices, or the places to send to, were opened from More. */ more?: boolean; x: number; y: number } | null>(null);
  const open = (of: "move" | "label" | "send" | "more") => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(menu ? null : { of, x: r.left, y: r.top - 4 });
  };
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  // Label, chosen from More, shows its choices in the same menu, with a way back.
  const labelRow = useRef<HTMLSpanElement>(null), sendRow = useRef<HTMLSpanElement>(null), cameFrom = useRef<"label" | "send">("label"), fromMore = menu?.more === true;
  const showFromMore = (of: "label" | "send", on: boolean) => () => { switched.current = true; cameFrom.current = of; setMenu((m) => m && { ...m, of: on ? of : "more", more: on }); };
  // The list of sessions replaces the lanes in the same menu: the keyboard goes on to its first row, and back to the row that opened it.
  const copyRow = useRef<HTMLSpanElement>(null), first = useRef<HTMLSpanElement>(null), switched = useRef(false);
  const showSessions = (on: boolean) => () => { switched.current = true; setMenu((m) => m && { ...m, of: on ? "sessions" : "move" }); };
  useLayoutEffect(() => {
    if (!switched.current || !menu) return;
    switched.current = false;
    (menu.of === "sessions" || menu.of === "label" || menu.of === "send" ? first : menu.of === "more" ? (cameFrom.current === "send" ? sendRow : labelRow) : copyRow).current?.closest<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menu]);
  const [copied, setCopied] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () => { void onCopy().then((ok) => { if (alive.current) setCopied(ok); }); };
  /** The arrows, Home and End go from button to button. */
  const walk = (e: KeyboardEvent) => {
    const key = e.key === "ArrowRight" ? "ArrowDown" : e.key === "ArrowLeft" ? "ArrowUp" : e.key === "Home" || e.key === "End" ? e.key : "";
    if (!key || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(e.currentTarget instanceof HTMLElement)) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")], at = all.indexOf(e.target as HTMLElement);
    const to = at < 0 ? null : listStep(key, at, all.length);
    if (to === null) return;
    e.preventDefault(); e.stopPropagation();
    all[to]?.focus();
  };
  const voteTitle = voted ? `Take back your votes from ${cardsText(count)}` : left === null ? `Vote for ${cardsText(count)}` : `Vote for the selected cards. ${votesLeftText(left)}`;
  // Every step in the order it is drawn: as a button in the bar, or, where there is no room, as a row under More with the same words.
  const steps = [
    !readonly && { key: "move", button: <Button size="sm" kind="ghost" icon="move" haspopup="menu" expanded={menu?.of === "move" || menu?.of === "sessions"} onClick={open("move")}>Move to</Button>, row: null },
    !readonly && {
      key: "label", button: <Button size="sm" kind="ghost" icon="tag" haspopup="menu" expanded={menu?.of === "label"} onClick={open("label")}>Label</Button>,
      row: <MenuItem icon="tag" onClick={showFromMore("label", true)}><span ref={labelRow}>Label</span></MenuItem>,
    },
    !readonly && !!onTasks && {
      key: "tasks", button: <Button size="sm" kind="ghost" icon={TASK_ICON} haspopup="dialog" onClick={onTasks}>Make tasks</Button>,
      row: <MenuItem icon={TASK_ICON} onClick={pick(() => onTasks?.())}>Make tasks</MenuItem>,
    },
    !readonly && {
      key: "vote", button: <Button size="sm" kind="ghost" icon="up" pressed={voted} title={voteTitle} onClick={onVote}>{voted ? "Voted" : "Vote"}</Button>,
      row: <MenuItem icon="up" check={voted} onClick={pick(onVote)}>{voted ? "Voted" : "Vote"}</MenuItem>,
    },
    !!onSend && {
      key: "send", button: <Button size="sm" kind="ghost" icon="send" haspopup="menu" expanded={menu?.of === "send"} onClick={open("send")}>Send to</Button>,
      row: <MenuItem icon="send" onClick={showFromMore("send", true)}><span ref={sendRow}>Send to</span></MenuItem>,
    },
    {
      key: "copy", button: <Button size="sm" kind="ghost" icon={copied ? "check" : "copy"} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>,
      row: <MenuItem icon="copy" onClick={pick(copy)}>Copy</MenuItem>,
    },
    // Someone who can only look has no Move to, whose menu holds this otherwise.
    readonly && !!onTake && {
      key: "take", button: <Button size="sm" kind="ghost" icon="popout" haspopup="dialog" onClick={onTake}>{TAKE_CARDS}</Button>,
      row: <MenuItem icon="popout" onClick={pick(() => onTake?.())}>{TAKE_CARDS}</MenuItem>,
    },
    !readonly && {
      key: "delete", button: <Button size="sm" kind="ghost" icon="trash" title={`Delete ${cardsText(count)}`} onClick={onDelete}>Delete</Button>,
      row: <MenuItem icon="trash" danger onClick={pick(onDelete)}>Delete</MenuItem>,
    },
  ].filter((x) => !!x);
  const bar = useRef<HTMLDivElement>(null);
  const fold = useFold(bar, steps.length, `${count} ${voted}`), shown = steps.slice(0, steps.length - fold), rest = steps.slice(steps.length - fold);
  return (
    <div ref={bar} class="picked-bar" role="toolbar" aria-label="Selected cards" onKeyDown={walk}>
      <span class="picked-n">{pickedSaid(count)}</span>
      {shown.map((x) => <Fragment key={x.key}>{x.button}</Fragment>)}
      {rest.length > 0 && <IconButton icon={copied && rest.some((x) => x.key === "copy") ? "check" : "more"} label="More for the selected cards" haspopup="menu" expanded={menu?.of === "more" || fromMore} onClick={open("more")} />}
      <IconButton icon="x" size={14} label="Clear the selection" onClick={onClear} />
      {menu && (
        <Popover x={menu.x} y={menu.y} up width={menu.of === "sessions" || menu.of === "send" ? SESSIONS_WIDTH : menu.of === "move" && onTake ? TAKE_WIDTH : MENU_WIDTH} label={menu.of === "move" ? "Move the selected cards to" : menu.of === "send" ? "Send the selected cards to" : menu.of === "sessions" ? "Copy the selected cards to" : menu.of === "more" ? "More for the selected cards" : "Label the selected cards"} onClose={() => setMenu(null)}>
          {menu.of === "move"
            ? <>
              {lanes.map((l) => <MenuItem key={l.value} icon={LANE_ICON[l.value] ?? "move"} onClick={pick(() => onMove(l.value))}>{l.label}</MenuItem>)}
              {((sessions.length > 0 && onCopyTo) || onTake) && <MenuSep />}
              {sessions.length > 0 && onCopyTo && <MenuItem icon="copy" onClick={showSessions(true)}><span ref={copyRow}>{COPY_TO}</span></MenuItem>}
              {onTake && <MenuItem icon="popout" onClick={pick(onTake)}>{TAKE_CARDS}</MenuItem>}
            </> : menu.of === "send" ? <>
              {fromMore && <><MenuItem icon="left" onClick={showFromMore("send", false)}><span ref={first}>Back</span></MenuItem><MenuSep /></>}
              <MenuItem icon="lay1" sub="A sticky note each, in Canvas" onClick={pick(() => onSend?.("board"))}>A board</MenuItem>
              <MenuItem icon="play" sub="A frame each, to present from Canvas" onClick={pick(() => onSend?.("slides"))}>Slides</MenuItem>
              <MenuItem icon="note" sub="One list, in Notes" onClick={pick(() => onSend?.("note"))}>A note</MenuItem>
              <MenuItem icon="agent" sub="Attach these cards to a chat" onClick={pick(() => onSend?.("agent"))}>The Agent</MenuItem>
              <MenuSep />
              <MenuItem icon="send" onClick={pick(() => onSend?.("app"))}>Another app…</MenuItem>
            </> : menu.of === "sessions" ? <>
              <MenuItem icon="left" onClick={showSessions(false)}><span ref={first}>Back</span></MenuItem>
              <MenuSep />
              {sessions.map((s) => <MenuItem key={s.session} icon={KIND_ICON[s.kind]} sub={lastDay(s.at)} onClick={pick(() => onCopyTo?.(s))}>{s.title}</MenuItem>)}
            </> : menu.of === "more" ? rest.map((x) => <Fragment key={x.key}>{x.key === "delete" && rest.length > 1 && <MenuSep />}{x.row}</Fragment>) : <>
              {fromMore && <><MenuItem icon="left" onClick={showFromMore("label", false)}><span ref={first}>Back</span></MenuItem><MenuSep /></>}
              {LABELS.map((l) => <MenuItem key={l} icon={LABEL_ICON[l]} onClick={pick(() => onLabel(l))}>{LABEL_TEXT[l]}</MenuItem>)}
              <MenuSep />
              <MenuItem icon="x" onClick={pick(() => onLabel(null))}>No label</MenuItem>
            </>}
        </Popover>
      )}
    </div>
  );
}
