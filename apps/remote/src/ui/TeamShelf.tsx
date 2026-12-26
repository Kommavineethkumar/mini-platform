// "Team shelf" on the paired phone: what the team is working from, and one press to have a thing open on the computer. One row until it
// is pressed, and none while the shelf is empty. The pure part is ../teamshelf.ts.
import { useRef, useState } from "preact/hooks";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { shelfSays, type Kept, type ShelfDigest, type ShelfWire } from "../teamshelf";
import { usePress } from "./usePress";

export interface TeamShelfProps {
  /** What the computer publishes; null when nothing is on the shelf, or there is no team in front. */
  digest: ShelfDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: ShelfWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

/** It was paired with less than full access. */
const MAY_NOT = "This phone may not do that. Connect it again with full access to open things on your computer from it.";

export function TeamShelf({ digest, online, send, haptic, newId = newCmdId }: TeamShelfProps) {
  const [open, setOpen] = useState(false);
  const top = useRef<HTMLButtonElement>(null);
  const { busy, said, press } = usePress({ card: "shelf", last: digest?.last, online, newId, mayNot: MAY_NOT });
  if (!digest?.items.length) return null;

  const { place, items, where } = digest;
  const show = (i: Kept) => { haptic?.(); press((cmd) => send({ shelf: 1, place, cmd, id: i.id })); };
  return (
    <section class="deck-sec ms sh" aria-labelledby="sh-h" onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); top.current?.focus({ preventScroll: true }); } }}>
      <div class="ms-top">
        <div>
          <h2 id="sh-h" class="m-h">Team shelf</h2>
          {!open && <p class="mt-here">{shelfSays(digest)}</p>}
        </div>
        <button ref={top} type="button" class="tb-btn" aria-expanded={open} onClick={() => { haptic?.(); setOpen(!open); }}>{open ? "Close" : "Show"}</button>
      </div>
      {open && (
        <>
          <p class="mt-line">Press one to open it on your computer.</p>
          {digest.old && <p class="mt-line">Your computer cannot reach your team right now. The shelf may have changed.</p>}
          <ul class="mt-list" aria-label={where ? `On the shelf of ${where}` : "On the shelf"}>
            {items.map((i) => (
              <li key={i.id}>
                {i.off ? <div class="mt-one"><Said i={i} /></div>
                  : <button type="button" class="mt-one" disabled={!online || busy} onClick={() => show(i)}><Said i={i} /></button>}
              </li>
            ))}
          </ul>
        </>
      )}
      <p class="pp-said" role="status">{said}</p>
    </section>
  );
}

function Said({ i }: { i: Kept }) {
  return (
    <span>
      <strong>{i.app ? `${i.title} · ${i.app}` : i.title}</strong>
      {i.note && <span class="mt-line">{i.note}</span>}
      <span class="mt-line">{i.off ?? (i.by ? `Kept by ${i.by}` : "")}</span>
    </span>
  );
}
