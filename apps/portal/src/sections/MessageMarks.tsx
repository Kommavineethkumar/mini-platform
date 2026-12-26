// Answering a message with one press: "React" on it, with the five marks by name, and under its words the marks it has.
import { useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { whoText, type Names } from "@mini/sdk/conversations";
import type { Address, Message } from "@mini/types";
import { MARKS, isMine, markLabel, whoMarked, type Mark } from "../marks";
import { bare } from "../util";

const WIDTH = 180;
const mineId = (me: Address): string => bare(me.replace(/^user:/, ""));
type Press = (m: Message, emoji: string) => void;

/** `stop`: Tab stops at this one; the arrow keys go to the same button on the other messages (`moveBetweenAdds`). */
export function ReactButton({ m, marks, names, me, stop, onPress, onThank }: { m: Message; marks: readonly Mark[]; names: Names; me: Address; stop: boolean; onPress: Press; /** Thanks whoever wrote it, in words. */ onThank?: (m: Message) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const open = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt(at ? null : { x: r.left, y: r.bottom + 4 });
  };
  return <>
    <button type="button" class="msg-add" data-add="react" tabIndex={stop ? 0 : -1} aria-haspopup="menu" aria-expanded={!!at}
      aria-label={`React to the message from ${whoText(m.from, names, me)}`} onClick={open}>React</button>
    {at && <Popover x={at.x} y={at.y} width={WIDTH} label="React" onClose={() => setAt(null)}>
      {MARKS.map(({ emoji, label }) => <MenuItem key={emoji} check={isMine(marks, emoji, mineId(me))} onClick={() => { setAt(null); onPress(m, emoji); }}>
        <span aria-hidden="true">{emoji}{"\u00a0\u00a0"}</span>{label}
      </MenuItem>)}
      {onThank && <><MenuSep /><MenuItem icon="star" onClick={() => { setAt(null); onThank(m); }}>Say thanks…</MenuItem></>}
    </Popover>}
  </>;
}

/** The marks on a message and how many put each. Pressing one adds yours or takes it back; without `onPress` they are only shown. */
export function MarkChips({ m, marks, names, me, onPress }: { m: Message; marks: readonly Mark[]; names: Names; me: Address; onPress?: Press }) {
  if (!marks.length) return null;
  const press = (e: MouseEvent, k: Mark, mine: boolean) => {
    const el = e.currentTarget as HTMLElement;
    // The last one's own mark goes with its button, so the keyboard goes on from the message.
    if (mine && k.by.length === 1 && el.ownerDocument.activeElement === el) el.closest(".msg-item")?.querySelector<HTMLElement>('[data-add="react"]')?.focus();
    onPress?.(m, k.emoji);
  };
  return <ul class="msg-marks" aria-label="Reactions">
    {marks.map((k) => {
      const mine = isMine(marks, k.emoji, mineId(me)), who = whoMarked(k, names, me), face = <><span aria-hidden="true">{k.emoji}</span><span class="num" aria-hidden="true">{k.by.length}</span></>;
      return <li key={k.emoji}>{onPress
        ? <button type="button" class="msg-mark" aria-pressed={mine} aria-label={`${markLabel(k.emoji)}, ${k.by.length}`} title={who} onClick={(e) => press(e, k, mine)}>{face}</button>
        : <span class="msg-mark" title={who}>{face}<span class="sr-only">{who}</span></span>}</li>;
    })}
  </ul>;
}
