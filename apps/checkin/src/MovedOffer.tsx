// Under "Draft from my tasks" in a shared project: what moved between the person and others, each line ticked and theirs to
// leave out before it goes in. See moved.ts for which lines there are.
import { useState } from "preact/hooks";
import { Button, Checkbox, IconButton, LinkButton } from "@mini/kit";
import type { Draft } from "./core";
import { onDay } from "./days";
import { fieldLabel } from "./leftOff";
import { notSaid, type MovedLine } from "./moved";
import type { Moved } from "./useMoved";

export function MovedOffer({ moved, form, busy, onAdd }: { moved: Moved; form: Draft; busy: boolean; onAdd(lines: MovedLine[]): void }) {
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  if (moved.failed) return <p class="muted lab-small" role="status">What moved between you and others could not be read. <LinkButton onClick={moved.look}>Try again</LinkButton></p>;
  const { offer } = moved, lines = offer ? notSaid(form, offer.lines) : [];
  const missed = offer?.missed ? "Some comments could not be read, so a line may be missing." : "";
  if (!offer || (!lines.length && !missed)) return null;
  const picked = lines.filter(l => !out.has(l.key));
  const leave = (key: string, on: boolean) => setOut(had => { const next = new Set(had); if (on) next.delete(key); else next.add(key); return next; });
  return <section class="moved-offer mini-settle-sm" aria-labelledby="moved-title">
    <div class="lab-head"><div><h2 id="moved-title">Between you and others</h2>
      <p class="muted lab-small">{offer.last === null ? "From this project’s Board in the last week." : `From this project’s Board since your last check-in, ${onDay(offer.last, Date.now())}.`} Untick what you want to leave out.</p></div>
      <IconButton icon="x" label="Leave these out" onClick={moved.close} /></div>
    {lines.length > 0 && <div role="group" aria-labelledby="moved-title" class="moved-lines">
      {lines.map(l => <Checkbox key={l.key} checked={!out.has(l.key)} label={l.text} sub={fieldLabel[l.box]} onChange={on => leave(l.key, on)} />)}
    </div>}
    {missed && <p class="muted lab-small" role="status">{missed} <LinkButton onClick={moved.look}>Try again</LinkButton></p>}
    {lines.length > 0 && <div class="actions"><Button size="sm" disabled={busy || !picked.length} onClick={() => onAdd(picked)}>{picked.length === 1 ? "Add 1 line" : `Add ${picked.length} lines`}</Button></div>}
  </section>;
}
