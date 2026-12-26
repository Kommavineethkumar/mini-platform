// A past check-in's More menu: a copy of it as text, and "Send to…", which hands it to the app the person picks in Mini's
// chooser (`share.text`, CONTRACT § 3.8, docs/design/cross-app-flow.md). What goes is the check-in as it reads here and its id,
// so it can be opened again: never the replies, who has read it, or a project's or person's id.
import { mini } from "@mini/sdk";
import { IconButton, MenuItem, Popover, WentTo, useWentTo } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, healthLabel, type Update } from "./core";
import { plainCheckin } from "./spoken";

const WIDTH = 220;
/** The way back that names a check-in, as it is sent and as Mini remembers where it went. */
const checkinBack = (update: string) => ({ view: "main", params: { update } });
/** Said to the line under a check-in (EntryWent) once it was sent from its menu. */
const SENT = "checkin.sent";

export function checkinShare(u: Pick<Update, "id" | "body" | "health" | "createdAt" | "author">, now: number) {
  const at = new Date(u.createdAt), day = at.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(at.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
  // A check-in of this device has "You" for its author, which is nobody to who reads it elsewhere.
  const name = u.author?.name?.trim(), who = name === "You" ? "" : name;
  return {
    title: `Check-in${who ? ` by ${who}` : ""}, ${day}`.slice(0, 160),
    // On track is what a check-in is when it says nothing else, here as on the card.
    text: u.health === "on_track" ? u.body : `${healthLabel(u.health)}\n\n${u.body}`,
    back: checkinBack(u.id),
  };
}

export function EntryMore({ u, onNotice }: { u: Update; onNotice: (words: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  /** The menu gives way; what follows (a copy, Mini's chooser) finds the keyboard on its button. */
  const close = () => { setAt(null); box.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const copy = () => { close(); void navigator.clipboard?.writeText(plainCheckin(u)).then(() => onNotice("Check-in copied."), () => onNotice("Could not copy this check-in.")); };
  const send = async () => {
    close();
    // Mini's own notice says what became of it.
    try { await mini.intents.send({ intent: "share.text", choose: true, data: checkinShare(u, Date.now()) }); } catch (e) { onNotice(`This check-in was not sent. ${explain(e)}`); }
    window.dispatchEvent(new CustomEvent(SENT, { detail: u.id }));
  };
  return <span ref={box} data-open={at ? "" : undefined}>
    <IconButton icon="more" label="More for this check-in" haspopup="menu" expanded={!!at} onClick={e => {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? null : { x: Math.max(8, b.right - WIDTH), y: b.bottom + 4 });
    }} />
    {at && <Popover x={at.x} y={at.y} width={WIDTH} label="More for this check-in" onClose={close}>
      <MenuItem icon="copy" onClick={copy}>Copy as text</MenuItem>
      <MenuItem icon="send" onClick={() => void send()}>Send to…</MenuItem>
    </Popover>}
  </span>;
}

/** Where this check-in went (Labs "Remember where you sent things"), under its words. `near`: one of the newest, or the one that was opened; an older one is asked about once it is sent. */
export function EntryWent({ id, near }: { id: string; near: boolean }) {
  const [sent, setSent] = useState(false);
  const { went, look } = useWentTo(near || sent ? id : null, () => mini.links.of(checkinBack(id)));
  useEffect(() => {
    const heard = (e: Event) => { if ((e as CustomEvent).detail === id) { setSent(true); look(); } };
    window.addEventListener(SENT, heard);
    return () => window.removeEventListener(SENT, heard);
  }, [id, look]);
  return <WentTo went={went} />;
}
