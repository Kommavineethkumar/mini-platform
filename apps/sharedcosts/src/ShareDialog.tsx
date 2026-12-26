// The dialogs about sharing a group with a team, and the one question a teammate is asked: who they are in it.
import { BusyButton, Button, Chip, ChipGroup, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import { type GroupFull, messageOf } from "./shared";
import { useSaving } from "./useSaving";

function Ask({ title, lines, act, busyLabel, danger, onAct, onClose }: { title: string; lines: string[]; act: string; busyLabel: string; danger?: boolean; onAct: () => Promise<void>; onClose: () => void }) {
  const { busy, begin, end } = useSaving(), [error, setError] = useState<string | null>(null);
  async function go(): Promise<void> {
    if (!begin()) return;
    setError(null);
    try { await onAct(); } catch (e) { setError(messageOf(e)); end(); }
  }
  return (
    <Dialog title={title} width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind={danger ? "danger" : "primary"} busy={busy} busyLabel={busyLabel} onClick={() => void go()}>{act}</BusyButton></>}>
      <div class="says"><ErrorNote error={error} />{lines.map((l) => <p key={l}>{l}</p>)}</div>
    </Dialog>
  );
}

export function ShareDialog({ group: g, place, onShare, onClose }: { group: GroupFull; place: string; onShare: () => Promise<void>; onClose: () => void }) {
  return <Ask title={`Share “${g.name}” with ${place}`} act="Share group" busyLabel="Sharing…" onAct={onShare} onClose={onClose} lines={[
    `Everyone in ${place} sees the whole group: the people in it, every cost and payment with its note, and who owes whom.`,
    "Everyone who can edit there can add costs and payments, and change them.",
    "Mini moves no money. You can stop sharing whenever you like.",
  ]} />;
}

export function StopDialog({ group: g, onStop, onClose }: { group: GroupFull; onStop: () => Promise<void>; onClose: () => void }) {
  const place = g.shared?.with ?? "";
  return <Ask title={`Stop sharing “${g.name}”?`} act="Stop sharing" busyLabel="Stopping…" danger onAct={onStop} onClose={onClose} lines={g.shared?.mine ? [
    `The group is yours alone again, with every cost and payment in it. It leaves everyone else in ${place}.`,
  ] : [
    `${g.shared?.by} shared this group. You get it, with every cost and payment in it, and nobody else in ${place} has it any more, ${g.shared?.by} included.`,
  ]} />;
}

/** Until the person says who they are in a shared group, nothing can say what they owe. */
export function WhoAreYou({ group: g, onPick }: { group: GroupFull; onPick: (person: { id: string } | "new") => void }) {
  return (
    <section class="who" aria-labelledby="who">
      <h2 id="who">Which one are you?</h2>
      <p class="muted">Pick your name to see what you owe.</p>
      <ChipGroup label="Which one are you?">
        {g.people.filter((p) => !p.linked).map((p) => <Chip key={p.id} onClick={() => onPick({ id: p.id })}>{p.name}</Chip>)}
        <Chip icon="plus" onClick={() => onPick("new")}>Add me</Chip>
      </ChipGroup>
    </section>
  );
}
