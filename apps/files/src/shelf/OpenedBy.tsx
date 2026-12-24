// "Opened by Ben and Priya" under a shared file, and the one place that notes that this person opened it: after the preview was in
// front of them for two seconds, or once they saved a copy, and only after Shared files told them so (ShelfSheet.tsx).
import { Icon, useCollabRoom } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ShelfHost } from "./host";
import { type ListRoom, sayOpened } from "./jobs";
import { checkOpening, clock, LOOKED_MS, openedRoom, openedWords, openings, type Who } from "./opened";
import { useRoom } from "./rooms";
import { useSaid } from "./said";
import type { SharedFile } from "./shelf";

export function OpenedBy({ host, file, front, saved, told, now }: { host: ShelfHost; file: SharedFile; /** The preview of the version in use is in front of the person. */ front: boolean; /** The version they saved a copy of just now. */ saved?: number; /** They were told that teammates see it. */ told: boolean; now: number }) {
  const { me, device } = host, { room } = useRoom(openedRoom(file.id), host.scopeKey, checkOpening);
  const { entries, status, readOnly } = useCollabRoom(room);
  const who = useMemo(() => openings(entries, file), [entries, file]);
  const mine = file.by.id === me?.id, live = !!room && status === "live";
  const due = told && live && !readOnly && !host.readOnly && !!me && !mine && !who.now.some((w) => w.id === me.id);
  const sent = useRef<string>();
  const say = async () => {
    if (!room || !me || sent.current === file.copy) return;
    sent.current = file.copy;
    // Nobody waits for this. What did not go is noted when they open the file again.
    try { await sayOpened(device, room as unknown as ListRoom, file, me, Date.now()); } catch { sent.current = undefined; }
  };
  useEffect(() => {
    if (!due || !front) return;
    const timer = setTimeout(() => void say(), LOOKED_MS);
    return () => clearTimeout(timer);
  }, [due, front, file.copy]);
  useEffect(() => { if (due && saved === file.version) void say(); }, [due, saved, file.version]);

  const [open, setOpen] = useState(false);
  const said = useSaid(who.now.map((w) => ({ id: `${w.id}:${file.version}`, words: mine ? `${w.name} opened ${file.name}` : "" })), live);
  const words = openedWords(who, file, me?.id, live);
  const list = (all: Who[]) => <ul class="shelf-opened-list">{all.map((w) => <li key={w.id}>{w.id === me?.id ? "You" : w.name}, {clock(w.at, now)}</li>)}</ul>;
  return <>
    <div class="sr-only" aria-live="polite">{said}</div>
    {words && <div class="shelf-opened">
      <button type="button" class="shelf-opened-by" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="eye" size={13} /><span>{words}</span><Icon name={open ? "up" : "down"} size={12} /></button>
      {open && <div class="shelf-opened-who">
        {who.now.length > 0 && list(who.now)}
        {who.before.length > 0 && <><p class="shelf-opened-when">Before the last update</p>{list(who.before)}</>}
        <p class="shelf-quiet">People who can only look here, or who have an older Mini, are not shown.</p>
      </div>}
    </div>}
  </>;
}
