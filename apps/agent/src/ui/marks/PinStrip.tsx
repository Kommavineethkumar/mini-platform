// The messages pinned to the top of the open chat: one quiet line under the header. A press goes to the message, and with more than
// one the next press goes to the next. The list has them all, each with its way off.
import { Icon, IconButton, MenuItem, Popover } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import type { Pin } from "../../core/marks";
import type { Controller, UiState } from "../controller";
import { tried } from "./acts";
import "./marks.css";

const who = (p: Pin) => (p.who === "you" ? "You" : "Agent");

export function PinStrip({ c, s, chat }: { c: Controller; s: UiState; chat: string }) {
  const pins = s.marks?.all[chat]?.pins ?? [], [at, setAt] = useState(0), [menu, setMenu] = useState<{ x: number; y: number }>();
  const list = useRef<HTMLSpanElement>(null), i = Math.min(at, pins.length - 1), pin = pins[i];
  if (!pin) return null;
  const go = (p: Pin) => { c.set({ keptOpen: { chat, item: p.item } }); };
  const off = (p: Pin) => { void tried(c, c.marks.unpin(chat, p.item)); };
  const many = pins.length > 1;
  return (
    <section class="mk-pins" aria-label="Pinned in this chat">
      {many ? <span class="mk-ticks" aria-hidden="true">{pins.map((p, n) => <i key={p.item} data-on={n === i ? "" : undefined} />)}</span> : <Icon name="pin" size={13} />}
      <button type="button" class="mk-pin" title="Go to this message" onClick={() => { go(pin); if (many) setAt((i + 1) % pins.length); }}>
        <b>{who(pin)}</b><span dir="auto">{pin.text}</span>
      </button>
      {many ? <span ref={list}><button type="button" class="mk-count" aria-haspopup="menu" aria-expanded={!!menu} aria-label={`${pins.length} pinned messages`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? undefined : { x: r.right - 320, y: r.bottom + 4 }); }}>{i + 1} of {pins.length}<Icon name="down" size={11} /></button></span>
        : <IconButton icon="x" size={12} label="Unpin" onClick={() => off(pin)} />}
      {menu && <Popover x={Math.max(8, menu.x)} y={menu.y} width={320} label="Pinned in this chat" onClose={() => { setMenu(undefined); list.current?.querySelector("button")?.focus({ preventScroll: true }); }}>
        {pins.map((p, n) => <MenuItem key={p.item} icon="pin" sub={who(p)} selected={n === i} onClick={() => { setMenu(undefined); setAt(n); go(p); }}>{p.text.length > 90 ? `${p.text.slice(0, 88).trimEnd()}…` : p.text}</MenuItem>)}
        <hr class="mk-hr" />
        <MenuItem icon="x" onClick={() => { setMenu(undefined); off(pin); }}>Unpin the one shown</MenuItem>
      </Popover>}
    </section>
  );
}
