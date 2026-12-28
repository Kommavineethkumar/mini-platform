// Above the shared week: what is left over of the last dinners, so that someone has it for lunch and it is not thrown away. It is
// up here because yesterday's dinner is not among the seven days any more.
import { BusyButton, Button } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Desk, Done, WeekPlan } from "./api";
import { LEFT_MANY, type LeftOver } from "./dinners";
import { Words } from "./parts";
import { TakeDialog } from "./TakeDialog";

export function LeftLine({ left, place, mayWrite, desk, onChange }: { left: NonNullable<WeekPlan["left"]>; place: string; mayWrite: boolean; desk: Desk; onChange: (l: LeftOver) => void }) {
  const [busy, setBusy] = useState(""), [taking, setTaking] = useState<LeftOver | null>(null);
  const many = (l: LeftOver): boolean => l.portions >= LEFT_MANY || (l.takes?.n ?? 0) > 1 || !!l.takes?.to;
  if (!left.all.length) return null;
  async function run(l: LeftOver, work: () => Promise<Done>): Promise<void> {
    if (busy) return;
    setBusy(l.id);
    try { const r = await work(); desk.tell(r.message, r.undo); } catch (e) { desk.fail(e); }
    setBusy("");
  }
  return (
    <>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="lines-up" role="list" aria-label="Left over">
        {left.all.map((l) => (
          <li key={l.id} data-mine={l.mine || undefined}>
            <Words class="line-text">{l.text}</Words>
            {mayWrite && (
              <span class="do">
                <Button size="sm" label={`Change what is left of ${l.name}`} onClick={() => onChange(l)}>Change</Button>
                {many(l)
                  ? <Button size="sm" label={l.mine ? `Change what you take of ${l.name}` : `Take some ${l.name}`} disabled={!l.free && !l.mine} onClick={() => setTaking(l)}>{l.mine ? "Change yours" : "Take some"}</Button>
                  : <BusyButton size="sm" busy={busy === l.id} label={l.mine ? `Leave ${l.name} for someone else` : `I’ll have some ${l.name}`} onClick={() => void run(l, () => left.have(l, l.mine ? 0 : 1))}>{l.mine ? "Not after all" : "I’ll have some"}</BusyButton>}
              </span>
            )}
          </li>
        ))}
      </ul>
      {taking && <TakeDialog left={taking} place={place} onClose={() => setTaking(null)} onSave={async (n, to) => { const r = await left.have(taking, n, to); setTaking(null); desk.tell(r.message, r.undo); }} />}
    </>
  );
}
