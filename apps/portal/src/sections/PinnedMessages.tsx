// What a conversation keeps at its top: one line with the message pinned last, and the rest under a press. Pressing one goes to it.
import { useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { whoText, type Names } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";
import { quoteOf } from "../answering";
import { toPortalError } from "../host";
import { toast } from "../kitx";
import type { Pin } from "../portal";
import type { Pins } from "../usePins";
import { shortWhen } from "@mini/briefs";

export function PinnedMessages({ pins, names, me, onFind, onNone }: { pins: Pins; names: Names; me: Address; onFind: (id: string) => void; /** The last one was unpinned: the keyboard needs another place. */ onNone: () => void }) {
  const [wants, setOpen] = useState(false);
  const box = useRef<HTMLElement>(null);
  const { list, set } = pins, open = wants && list.length > 1;
  if (!list.length) return null;
  const unpin = async (p: Pin, from: HTMLElement) => {
    if (!set) return;
    const held = from.ownerDocument.activeElement === from;
    try { await set(p.id, false); }
    catch (e) { toast(toPortalError(e).message, "error"); return; }
    toast("Unpinned for everyone here", "ok", { label: "Undo", run: () => { set(p.id, true).catch((e: unknown) => toast(toPortalError(e).message, "error")); } });
    if (held) requestAnimationFrame(() => {
      const next = box.current?.querySelector<HTMLElement>("button");
      if (next) next.focus(); else onNone();
    });
  };
  const one = (p: Pin) => {
    const q = quoteOf(p, names, me), by = whoText(p.by, names, me);
    return <>
      <button type="button" class="msg-pin" data-pin={p.id} title={`Pinned by ${by === "You" ? "you" : by}`} aria-label={`Show the pinned message from ${q.who}, ${shortWhen(p.at)}: ${q.words}`} onClick={() => onFind(p.id)}>
        <Icon name="pin" size={13} />
        <span class={open ? "msg-pin-words" : "ell"}><b>{q.who}</b> {p.subject && `${p.subject}: `}{q.words}{p.cut && "…"}</span>
        {open && <span class="msg-row-time num">{shortWhen(p.at)}</span>}
      </button>
      {set && (open || list.length === 1) && <IconButton icon="x" label="Unpin for everyone" onClick={(e) => void unpin(p, e.currentTarget as HTMLElement)} />}
    </>;
  };
  return (
    <section ref={box} class="msg-pins" aria-label="Pinned messages" data-open={open ? "" : undefined}
      onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); box.current?.querySelector<HTMLElement>("[aria-expanded]")?.focus(); } }}>
      <div class="msg-pins-line">
        {open ? <span class="msg-pins-head">Pinned for everyone here</span> : one(list[0]!)}
        {list.length > 1 && <Button size="sm" kind="ghost" icon={open ? "up" : "down"} expanded={open} label={open ? "Show only the last pinned message" : `Show all ${list.length} pinned messages`} onClick={() => setOpen(!open)}>{open ? "Show less" : `${list.length} pinned`}</Button>}
      </div>
      {open && <ul>{list.map((p) => <li key={p.id}>{one(p)}</li>)}</ul>}
    </section>
  );
}
