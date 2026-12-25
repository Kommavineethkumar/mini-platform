// The last lines of "Get a table from this page": a tick that turns the copy into a file that follows the page, and how often Mini looks.
// While Mini looks at the page for the first time the panel waits; a workspace without a folder asks for one and goes on by itself.
import { Button, Checkbox, Select, Spinner } from "@mini/kit";
import { askForFolder, lookForFolder } from "@mini/sdk/workspaceFolder";
import { useEffect, useRef, useState } from "preact/hooks";
import { hasFolder } from "../keepTable";
import { mini } from "../mini";
import { fileName } from "../watch/table/link";
import type { ShownWatch } from "../watch/worker";
import { openTableFile } from "../watchPages";

export const PACES = [["60", "Every hour"], ["360", "Every 6 hours"], ["1440", "Every day"], ["10080", "Every week"]] as const;
export interface Keeping { on: boolean; every: string; state: "asked" | "busy" | "folder" }
export const useKeeping = () => useState<Keeping>({ on: false, every: "1440", state: "asked" });

export function KeepTable({ keeping, onChange, kept, part }: { keeping: Keeping; onChange(k: Keeping): void; kept?: ShownWatch; /** The page has more rows than Mini reads. */ part: boolean }) {
  if (kept?.file) return (
    <div class="pt-keep"><p class="pt-keep-on">{`${fileName(kept.file.path)} in Tables follows this table.`}</p><Button size="sm" onClick={() => openTableFile(kept.file?.path ?? "")}>Open</Button></div>
  );
  const busy = keeping.state === "busy";
  return (
    <div class="pt-keep">
      <Checkbox checked={keeping.on} disabled={busy} onChange={(on) => onChange({ ...keeping, on, state: "asked" })} label="Keep it up to date in Tables"
        sub={keeping.on ? `Mini looks at the page by itself and puts in what changed. Columns, notes and figures of your own stay.${part ? " Only the rows that Mini can read are followed." : ""}` : "A file that follows this page"} />
      {keeping.on && <Select ariaLabel="How often Mini looks at the page" value={keeping.every} disabled={busy} onChange={(every) => onChange({ ...keeping, every })} options={PACES.map(([value, label]) => ({ value, label }))} />}
    </div>
  );
}

/** The one button of the panel while the tick is set. */
export function KeepButton({ keeping, disabled, onStart, onChange }: { keeping: Keeping; disabled: boolean; onStart(): void; onChange(k: Keeping): void }) {
  const [asked, setAsked] = useState(false), start = useRef(onStart);
  start.current = onStart;
  // Only after the press: the table is set up the moment there is a folder.
  useEffect(() => {
    if (!asked) return;
    let looking = false, done = false;
    const off = lookForFolder(mini, () => {
      if (looking || done) return;
      looking = true;
      void hasFolder().then((yes) => { looking = false; if (yes && !done) { done = true; setAsked(false); start.current(); } });
    });
    return () => { done = true; off(); };
  }, [asked]);
  if (keeping.state === "folder") return <Button kind="primary" icon="folder" onClick={() => { setAsked(true); onChange({ ...keeping }); askForFolder(mini); }}>Set up a folder</Button>;
  return <Button kind="primary" disabled={disabled || keeping.state === "busy"} onClick={onStart}>{keeping.state === "busy" ? <><Spinner size={12} label="" />Looking at the page…</> : "Make the table"}</Button>;
}
