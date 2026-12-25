// "What your team did" on the paired phone: what is new since the person looked, over every app, and one press to have a thing open on
// the computer. One row until it is pressed, and none while teammates changed nothing. The pure part is ../changes.ts.
import { useRef, useState } from "preact/hooks";
import { ago } from "@mini/kit";
import { newSays, type Change, type ChangesDigest, type ChangesWire } from "../changes";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { usePress } from "./usePress";

export interface ChangesProps {
  /** What the computer publishes; null when teammates changed nothing, or there is no team in front. */
  digest: ChangesDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: ChangesWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

/** It was paired with less than full access. */
const MAY_NOT = "This phone may not do that. Connect it again with full access to open things on your computer from it.";

export function Changes({ digest, online, send, haptic, newId = newCmdId }: ChangesProps) {
  const [open, setOpen] = useState(false);
  const top = useRef<HTMLButtonElement>(null);
  const { busy, said, press } = usePress({ card: "changes", last: digest?.last, online, newId, mayNot: MAY_NOT });
  if (!digest?.items.length) return null;

  const { place, head, items } = digest, fresh = items.filter((i) => i.fresh), rest = items.filter((i) => !i.fresh);
  const close = () => {
    setOpen(false);
    // Looked at. When it does not get there the same things are new again next time, so nothing is said.
    if (online && fresh.length) void send({ changes: 1, place, cmd: newId(), press: "seen", head }).catch(() => {});
  };
  const show = (i: Change) => { haptic?.(); press((cmd) => send({ changes: 1, place, cmd, press: "open", id: i.id })); };
  const list = (of: readonly Change[], label: string) => (
    <ul class="mt-list" aria-label={label}>
      {of.map((i) => (
        <li key={i.id}>
          {i.off ? <div class="mt-one"><Said i={i} /></div>
            : <button type="button" class="mt-one" disabled={!online || busy} onClick={() => show(i)}><Said i={i} /></button>}
        </li>
      ))}
    </ul>
  );
  return (
    <section class="deck-sec ms wc" aria-labelledby="wc-h" onKeyDown={(e) => { if (open && e.key === "Escape") { e.stopPropagation(); close(); top.current?.focus({ preventScroll: true }); } }}>
      <div class="ms-top">
        <div>
          <h2 id="wc-h" class="m-h">What your team did</h2>
          {!open && <p class="mt-here">{newSays(digest)}</p>}
        </div>
        <button ref={top} type="button" class="tb-btn" aria-expanded={open} onClick={() => { haptic?.(); if (open) close(); else setOpen(true); }}>{open ? "Close" : "Show"}</button>
      </div>
      {open && (
        <>
          <p class="mt-line">Press one to open it on your computer.</p>
          {digest.old && <p class="mt-line">Your computer cannot reach your team right now. There may be newer changes.</p>}
          {fresh.length > 0 && <><h3 class="wc-part">New since you looked</h3>{list(fresh, "New since you looked")}</>}
          {rest.length > 0 && <>{fresh.length > 0 && <h3 class="wc-part">Seen before</h3>}{list(rest, fresh.length ? "Seen before" : `Changes in ${digest.where || "this workspace"}`)}</>}
          {digest.more > 0 && <p class="mt-line">{`${digest.more} more ${digest.more === 1 ? "is" : "are"} under “What changed” on your computer.`}</p>}
        </>
      )}
      <p class="pp-said" role="status">{said}</p>
    </section>
  );
}

function Said({ i }: { i: Change }) {
  const more = i.more ? `${i.more === 1 ? "1 more person" : `${i.more} more people`}, ` : "";
  return (
    <span>
      <strong>{i.app ? `${i.title} · ${i.app}` : i.title}</strong>
      <span class="mt-line">{i.who.map((w, n) => <span key={n}><b>{w.name}</b>{` ${w.did}, `}</span>)}{more}{ago(i.at).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}{i.off ? `. ${i.off}` : ""}</span>
    </span>
  );
}
