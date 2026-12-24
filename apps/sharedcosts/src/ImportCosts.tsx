// Bringing in a group from Splitwise or from this app's own file: the shared import window with who is who and where it goes.
import { ImportWindow } from "@mini/bring/importWindow";
import type { BroughtFile } from "@mini/bring/drop";
import { readTableText, TABLE_ACCEPT } from "@mini/bring/sheet";
import { Select } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { dayInWords, dayOf } from "./days";
import type { LastImport } from "./fileActions";
import { costs, messageOf, type Undo } from "./shared";
import { countWord } from "./words";

const BYTES_MAX = 1_000_000;
interface Choices { me?: number; target?: string }

export function ImportCosts({ group, brought, onDone, onFail, onClose }: { /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; /** The group it was opened from. */ group?: string; onDone: (message: string, group: string | undefined, undo?: Undo) => Promise<void>; onFail: (e: unknown) => void; onClose: () => void }) {
  const [last, setLast] = useState<LastImport | null>(null);
  // Only a way back that is offered; without an answer the window works as well.
  useEffect(() => { costs.call("sharedcosts.import.last.v1", {}).then((r) => setLast(r.last), () => undefined); }, []);
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { await onDone((await costs.call("sharedcosts.import.undo.v1", { id })).message, undefined); } catch (e) { onFail(e); }
  }
  return (
    <ImportWindow brought={brought} title="Import costs" sub="The CSV file of a group in Splitwise, or one that Shared costs saved. You see what it would add before anything changes."
      hint="In Splitwise, open the group on the website, then choose Export as spreadsheet." label="File with shared costs" accept={TABLE_ACCEPT} explain={messageOf} onClose={onClose} first={(group ? { target: group } : {}) as Choices}
      read={async ([f]) => ({ name: f?.file.name ?? "", text: f ? await readTableText(f.file, BYTES_MAX) : "" })}
      look={(file, choices) => costs.call("sharedcosts.import.preview.v1", { ...file, ...choices })}
      choose={(found, choices, set) => <>
        {/* Our own file says which one is “Me”, so there is nothing to ask. */}
        {!(found.people[found.me] === "Me" && choices.me === undefined) && (
          <Select label="Which one is you?" value={String(found.me)} onChange={(v) => set({ ...choices, me: Number(v) })}
            options={[...(found.me < 0 ? [{ value: "-1", label: "Choose your name" }] : []), ...found.people.map((name, i) => ({ value: String(i), label: name }))]} />
        )}
        {found.me >= 0 && found.targets.length > 1 && <Select label="Add to" value={found.target} onChange={(target) => set({ ...choices, target })} options={found.targets} />}
      </>}
      addLabel={(n) => `Add ${countWord(n, "entry", "entries")}`}
      add={async (file, choices) => {
        const r = await costs.call("sharedcosts.import.v1", { ...file, ...choices });
        onClose();
        await onDone(r.message, r.group?.id, r.undo);
      }}
      {...(last ? { last: `${countWord(last.count, "entry", "entries")} in ${last.group} from ${last.name}, ${dayInWords(dayOf(new Date(last.at)), dayOf(new Date()))}`, onTakeBack: () => void takeBack(last.id) } : {})} />
  );
}
