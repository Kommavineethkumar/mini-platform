// Review and commit (Labs, `labsCommit`): the line over one change of a file. Its tick says whether that change goes into the commit,
// and Put back takes it out of the file. It stays in sight while a long change is read.
import { Button, Checkbox } from "@mini/kit";
import { lineOf, type Part, sizeOf } from "./parts";

export function PartHead({ part, on, unchanged, busy, onTick, onPutBack }: { part: Part; on: boolean; unchanged: number; busy: boolean; onTick(yes: boolean): void; onPutBack(): void }) {
  const at = lineOf(part), { added, removed } = sizeOf(part);
  return (
    <div class="gc-part">
      <Checkbox checked={on} onChange={onTick} label={<><span aria-hidden="true">Line {at.toLocaleString("en-US")}</span><span class="sr-only">{`The change at line ${at}, ${added} added, ${removed} removed`}</span></>} />
      <span class="gc-n" aria-hidden="true">{!!added && <span class="add">+{added.toLocaleString("en-US")}</span>}{!!removed && <span class="del">−{removed.toLocaleString("en-US")}</span>}</span>
      {unchanged > 0 && <span class="gc-same">{unchanged.toLocaleString("en-US")} unchanged {unchanged === 1 ? "line" : "lines"} above</span>}
      <Button size="sm" kind="ghost" label={`Put the change at line ${at} back`} disabled={busy} onClick={onPutBack}>Put back</Button>
    </div>
  );
}
