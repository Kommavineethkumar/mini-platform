// Names off (Labs, namesOff.ts): the header's "Names off" pill and its note, the mask a card wears in place of a name,
// and which anonymous cards are yours on this device.
import "./namesOff.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, motionLevel, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Card } from "./model";
import {
  ANON_NAME, justSigned, loadMine, NAMES_OFF_ASIDE, NAMES_OFF_LINES, NAMES_OFF_PILL, NAMES_PARTLY_LINES, namesLab, rememberMine, signedTitle,
  smallRoomText, TURN_ON, UNMASK_MS,
} from "./namesOff";
import { onDevice } from "./kept";

/** Creative's `labsNamesOff` setting, followed live; off when Creative is not hosted. */
export function useNamesLab(): boolean {
  const [on, setOn] = useState(() => { try { return namesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(namesLab(s))); } catch { return undefined; } }, []);
  return on;
}

const storage = () => onDevice;

/** The anonymous cards you wrote in this session on this device, and how to add one. Kept on this device only. */
export function useMineAnon(session: string): { mine: ReadonlySet<string>; remember: (id: string) => void } {
  const [list, setList] = useState<string[]>(() => loadMine(session, storage()));
  const shown = useRef(session);
  useEffect(() => {
    if (shown.current === session) return;
    shown.current = session;
    setList(loadMine(session, storage()));
  }, [session]);
  // Another window of Creative on this device writing in the same session.
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key?.endsWith(`.${session}`)) setList(loadMine(session, storage())); };
    try { addEventListener("storage", on); } catch { return undefined; }
    return () => removeEventListener("storage", on);
  }, [session]);
  const mine = useMemo(() => new Set(list), [list]);
  const remember = useCallback((id: string) => setList(rememberMine(session, id, storage())), [session]);
  return { mine, remember };
}

/** A small mask, drawn in the current colour: the one picture of "no name" in Creative. */
export function MaskGlyph({ size = 14, class: cls }: { size?: number; class?: string }) {
  return (
    <svg class={`names-mask${cls ? ` ${cls}` : ""}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="currentColor" fill-rule="evenodd"
        d="M2.5 8.2c0-1 .8-1.7 1.8-1.6 2.6.3 4.7.9 6.2 1.8.9.5 2.1.5 3 0 1.5-.9 3.6-1.5 6.2-1.8 1-.1 1.8.6 1.8 1.6v1.6c0 4.3-2.3 7.2-5.4 7.2-1.7 0-2.9-.8-3.6-2.1-.3-.6-.9-.9-1.5-.9s-1.2.3-1.5.9c-.7 1.3-1.9 2.1-3.6 2.1-3.1 0-5.4-2.9-5.4-7.2V8.2Zm4 2.4c.7-.6 1.8-.7 2.6-.2.3.2.4.6.2.9-.6.8-1.6 1.1-2.5.8-.5-.2-.6-.9-.3-1.5Zm11 0c-.7-.6-1.8-.7-2.6-.2-.3.2-.4.6-.2.9.6.8 1.6 1.1 2.5.8.5-.2.6-.9.3-1.5Z" />
    </svg>
  );
}

/**
 * Who wrote a card, at its foot: a mask and "Anonymous" for a card with no name; a card its writer signed later shows the
 * name, and for a few seconds after they signed it the mask lifts off and the name settles in.
 */
export function CardWriter({ card, mine = false }: { card: Pick<Card, "by" | "anon" | "named">; mine?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  const lifting = justSigned(card, now) && motionLevel() === "full";
  useEffect(() => {
    if (!lifting || card.named === undefined) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, card.named + UNMASK_MS - Date.now()) + 20);
    return () => clearTimeout(t);
  }, [lifting, card.named]);
  if (card.by) {
    return (
      <span class={`by names-signed${lifting ? " unmasking" : ""}`} title={signedTitle(card.by.name)}>
        {lifting && <MaskGlyph size={12} class="lifting" />}
        <span class="names-name">{card.by.name}</span>
      </span>
    );
  }
  return (
    <span class="by names-anon" title={mine ? "You wrote this without your name. Only you can see that it's yours." : "Written without a name"}>
      <MaskGlyph size={12} />{ANON_NAME}
    </span>
  );
}

/** The mask on a lane's Add box while names are off: it drops in when names go off, lane after lane. */
export function AddMask() {
  return <span class="lane-mask" aria-hidden="true"><MaskGlyph size={14} /></span>;
}

/**
 * The header's "Names off" pill, shown while the session's names are off. It opens a short note on what that means;
 * whoever runs the session also gets the small-room caution and Turn names back on.
 */
export function NamesPill({ canRun, people, full = true, onTurnOn }: { canRun: boolean; people: number; full?: boolean; onTurnOn: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const caution = canRun ? smallRoomText(people) : null;
  const open = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) setAt(at ? null : { x: Math.max(8, r.right - 300), y: r.bottom + 6 });
  };
  const close = () => { setAt(null); btn.current?.focus(); };
  return (
    <>
      <button ref={btn} type="button" class="names-pill" aria-haspopup="dialog" aria-expanded={at !== null} onClick={open}
        title="New cards go in without a name">
        <MaskGlyph size={14} /><span>{NAMES_OFF_PILL}</span>
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={300} label={NAMES_OFF_PILL} role="dialog" onClose={close}>
          <div class="names-note">
            <p class="names-note-head"><MaskGlyph size={16} /><strong>{NAMES_OFF_PILL}</strong></p>
            {(full ? NAMES_OFF_LINES : NAMES_PARTLY_LINES).map((l) => <p key={l}>{l}</p>)}
            <p class="muted">{NAMES_OFF_ASIDE}</p>
            {caution && <p class="names-caution">{caution}</p>}
            {canRun && <Button size="sm" onClick={() => { setAt(null); onTurnOn(); }}>{TURN_ON}</Button>}
          </div>
        </Popover>
      )}
    </>
  );
}
