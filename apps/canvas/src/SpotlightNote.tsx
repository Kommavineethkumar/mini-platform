// Spotlight (Labs, spotlight.ts): the note that says my spotlight is on (with Stop), or the
// note that tells me a teammate asks everyone to follow, with Follow and Not now. Nobody's view moves until they choose.
import type { JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, useLeaving } from "@mini/kit";

export function SpotlightNote(p: {
  /** My spotlight is on; remote acceptance is not reported. */
  mine: boolean;
  /** A teammate's spotlight I have not answered. */
  invite: { id: string; name: string; hue: number } | null;
  follow(): void;
  dismiss(): void;
  stop(): void;
}): JSX.Element | null {
  const note = useRef<HTMLDivElement>(null), asked = useLeaving(note), mine = useLeaving<HTMLDivElement>();
  const previous = useRef<string>();
  const id = p.mine ? undefined : p.invite?.id;
  const doc = note.current?.ownerDocument;
  const active = doc?.hasFocus() ? doc.activeElement : null;
  const retired = id && previous.current && id !== previous.current && active instanceof HTMLButtonElement &&
    note.current?.contains(active) ? active : null;
  useLayoutEffect(() => {
    previous.current = id;
    // A different invitation may replace the controls without the person's choice. Focus the notice, never its Follow button.
    const next = note.current;
    const owner = next?.ownerDocument;
    if (retired && !retired.isConnected && next?.isConnected && owner?.hasFocus() && owner.activeElement === owner.body) {
      next.focus({ preventScroll: true });
    }
  });
  if (p.mine) {
    return (
      <div ref={mine} class="spotlight-pill" role="status" data-mine="">
        <span class="spotlight-dot" aria-hidden="true" />
        <span>Spotlight on. Teammates can choose to follow you.</span>
        <Button size="sm" kind="ghost" onClick={p.stop}>Stop</Button>
      </div>
    );
  }
  if (!p.invite) return null;
  return (
    <div ref={asked} tabIndex={-1} class="spotlight-pill" role="status" data-peer-hue={p.invite.hue % 8}>
      <span class="spotlight-dot" aria-hidden="true" />
      <span>{p.invite.name} asks everyone to follow along.</span>
      <Button key={`follow:${p.invite.id}`} size="sm" kind="ghost" onClick={p.follow}>Follow</Button>
      <Button key={`dismiss:${p.invite.id}`} size="sm" kind="ghost" onClick={p.dismiss}>Not now</Button>
    </div>
  );
}
