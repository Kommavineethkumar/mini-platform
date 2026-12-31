// The tickets of a booking, large and on white, for the counter and the gate: a code on one is as wide as the window lets it be.
import { Button, Dialog, IconButton, MenuItem, Popover } from "@mini/kit";
import { saveFile } from "@mini/bring/save";
import { useEffect, useRef, useState } from "preact/hooks";
import { ACCEPT, jpegOf, pastedPictures } from "./photo";
import { under, type Desk } from "./shared";
import { TICKETS_MAX } from "./tickets";
import { usePicture } from "./useJournal";
import type { TicketDesk } from "./useTickets";
import type { BookingOut } from "./worker";

const MENU = 220;

/** Opens the window's own file dialog. `pick` is what a button or a menu calls. */
export function usePick(onFiles: (files: File[]) => void) {
  const input = useRef<HTMLInputElement>(null);
  return {
    pick: () => input.current?.click(),
    input: <input ref={input} type="file" accept={ACCEPT} multiple hidden tabIndex={-1} aria-hidden="true" data-tickets="" onChange={(e) => { const el = e.currentTarget; onFiles([...(el.files ?? [])]); el.value = ""; }} />,
  };
}

export function TicketView({ trip, b, shared, tickets, desk }: { trip: string; b: BookingOut; shared: boolean; tickets: TicketDesk; desk: Desk }) {
  const photos = tickets.of(b.id), [at, setAt] = useState(0), [said, setSaid] = useState(""), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const index = Math.min(at, photos.length - 1), photo = photos[index], url = usePicture(trip, photo?.id, true), close = () => tickets.show(null);
  const add = useRef(tickets.add);
  add.current = tickets.add;
  const { pick, input } = usePick((files) => void tickets.add(b, files));
  useEffect(() => { if (!photo) close(); }, [photo]);
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { const files = pastedPictures(e); if (files.length) { e.preventDefault(); void add.current(b, files); } };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [b.id]);
  if (!photo) return null;
  const many = photos.length > 1, go = (by: 1 | -1) => { const to = (index + by + photos.length) % photos.length; setAt(to); setSaid(`Ticket ${to + 1} of ${photos.length}`); };
  const keys = (e: KeyboardEvent) => { if (many && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); go(e.key === "ArrowRight" ? 1 : -1); } };
  const save = () => { setMenu(null); const file = `${b.title}${many ? ` ${index + 1}` : ""}.jpg`.replace(/[\\/:*?"<>|]/g, "-"); if (url && saveFile(file, jpegOf(url), "image/jpeg")) desk.tell(`Saving “${file}” to your downloads`); else desk.fail(new Error("The ticket could not be saved from this window.")); };
  return (
    <Dialog title={b.title} sub={many ? `Ticket ${index + 1} of ${photos.length}` : "Ticket"} width={900} onClose={close}
      footer={<>
        <IconButton icon="more" label="More for this ticket" haspopup="menu" onClick={(e) => setMenu(under(e, MENU))} />
        {many && <><IconButton icon="left" label="Ticket before" onClick={() => go(-1)} /><IconButton icon="right" label="Next ticket" onClick={() => go(1)} /></>}
        <span class="tr-foot-start" /><Button kind="primary" onClick={close}>Done</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys do what the two buttons do */}
      <div class="tr-ticket" onKeyDown={keys}>
        <span class="sr-only" role="status">{said}</span>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a tall ticket is scrolled with the keys */}
        <figure tabIndex={0} aria-label={`Ticket ${index + 1} of ${photos.length}`} style={{ "--r": photo.ratio }}>
          {url ? <img key={photo.id} src={url} alt={`Ticket ${index + 1} of ${b.title}`} draggable={false} /> : <p role={url === "" ? "alert" : undefined}>{url === "" ? "This picture could not be read." : ""}</p>}
        </figure>
        {shared && <p class="muted tr-small">Only you see this, on this computer. It is not shared with the trip.</p>}
        {input}
      </div>
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="More for this ticket" onClose={() => setMenu(null)}>
        {photos.length < TICKETS_MAX && <MenuItem icon="image" onClick={() => { setMenu(null); pick(); }}>Add another…</MenuItem>}
        <MenuItem icon="download" onClick={save}>Save to a file</MenuItem>
        <MenuItem icon="trash" danger onClick={() => { setMenu(null); void tickets.remove(b, photo.id); }}>Remove this ticket</MenuItem>
      </Popover>}
    </Dialog>
  );
}
