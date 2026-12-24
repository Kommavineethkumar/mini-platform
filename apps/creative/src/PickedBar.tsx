// What to do with the cards picked on the board (picked.ts): one quiet bar under it, there only while cards are picked.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, MenuItem, MenuSep, Popover, listStep } from "@mini/kit";
import { LABEL_ICON, LABEL_TEXT, LABELS, type Label } from "./model";
import { cardsText, pickedSaid } from "./picked";
import "./picked.css";

const MENU_WIDTH = 200;
const COPIED_MS = 1500;

export function PickedBar({ count, lanes, readonly, onMove, onLabel, onCopy, onDelete, onClear }: {
  count: number;
  lanes: readonly { value: string; label: string }[];
  readonly: boolean;
  onMove: (lane: string) => void;
  onLabel: (label: Label | null) => void;
  /** Settles true once the words are on the clipboard. */
  onCopy: () => Promise<boolean>;
  onDelete: () => void;
  onClear: () => void;
}) {
  const [menu, setMenu] = useState<{ of: "move" | "label"; x: number; y: number } | null>(null);
  const open = (of: "move" | "label") => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(menu ? null : { of, x: r.left, y: r.top - 4 });
  };
  const pick = (run: () => void) => () => { setMenu(null); run(); };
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
  return (
    <div class="picked-bar" role="toolbar" aria-label="Selected cards" onKeyDown={walk}>
      <span class="picked-n">{pickedSaid(count)}</span>
      {!readonly && <Button size="sm" kind="ghost" icon="move" haspopup="menu" expanded={menu?.of === "move"} onClick={open("move")}>Move to</Button>}
      {!readonly && <Button size="sm" kind="ghost" icon="tag" haspopup="menu" expanded={menu?.of === "label"} onClick={open("label")}>Label</Button>}
      <Button size="sm" kind="ghost" icon={copied ? "check" : "copy"} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
      {!readonly && <Button size="sm" kind="ghost" icon="trash" title={`Delete ${cardsText(count)}`} onClick={onDelete}>Delete</Button>}
      <IconButton icon="x" size={14} label="Clear the selection" onClick={onClear} />
      {menu && (
        <Popover x={menu.x} y={menu.y} up width={MENU_WIDTH} label={menu.of === "move" ? "Move the selected cards to" : "Label the selected cards"} onClose={() => setMenu(null)}>
          {menu.of === "move"
            ? lanes.map((l) => <MenuItem key={l.value} icon="move" onClick={pick(() => onMove(l.value))}>{l.label}</MenuItem>)
            : <>
              {LABELS.map((l) => <MenuItem key={l} icon={LABEL_ICON[l]} onClick={pick(() => onLabel(l))}>{LABEL_TEXT[l]}</MenuItem>)}
              <MenuSep />
              <MenuItem icon="x" onClick={pick(() => onLabel(null))}>No label</MenuItem>
            </>}
        </Popover>
      )}
    </div>
  );
}
