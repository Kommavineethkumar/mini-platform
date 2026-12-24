// Open and make zip files (Labs): before a folder or several items are packed. The folders are looked through at once, so what goes
// in, what stays out and the limit are there to read before "Make zip" is pressed.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, fileNameProblem, Icon, platformKind, Spinner } from "@mini/kit";
import { explain } from "../api";
import { requireLeafName } from "../policy";
import { countFiles, sizeWords } from "./contents";
import { workspaceDisk } from "./disk";
import { leftWords, limitWords, planZip, zipNameFor, type InPlan } from "./make";
import type { ZipTarget } from "./useZip";
import "./zip.css";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function MakeDialog({ items, folder, workspace, onMake, onClose }: { items: readonly ZipTarget[]; folder: string; workspace: string | undefined; onMake: (plan: InPlan, name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(() => zipNameFor(items.map((i) => ({ ...i, size: 0 })), folder).replace(/\.zip$/i, ""));
  const [plan, setPlan] = useState<InPlan>();
  const [seen, setSeen] = useState(0);
  const [failed, setFailed] = useState("");
  const [wrong, setWrong] = useState("");
  const [attempt, setAttempt] = useState(0);
  const composing = useRef(false);
  useEffect(() => {
    let live = true;
    setPlan(undefined); setFailed(""); setSeen(0);
    void (async () => {
      const disk = workspaceDisk(workspace), picks = [];
      for (const { path, dir } of items) {
        const facts = await disk.stat(path);
        if (!facts || facts.dir !== dir) throw new Error(`${leaf(path)} is no longer in this place.`);
        picks.push({ path, dir, size: facts.size, mtime: facts.mtime });
      }
      const made = await planZip(picks, disk, () => live, (n) => { if (live) setSeen(n); });
      if (live) setPlan(made);
    })().catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [attempt]);
  const make = () => {
    if (!plan || plan.refused || composing.current) return;
    try {
      const whole = `${requireLeafName(name).replace(/\.zip$/i, "")}.zip`, refused = fileNameProblem(whole, platformKind());
      if (refused) throw new Error(refused);
      onMake(plan, requireLeafName(whole));
    } catch (e) { setWrong(explain(e)); }
  };
  const [only] = items, title = items.length === 1 && only ? `Make a zip of ${leaf(only.path)}` : `Make a zip of ${items.length} items`;
  const left = plan ? leftWords(plan) : "", empty = plan && !plan.refused && !plan.files;
  return <Dialog title={title} width={460} onClose={onClose} canEscape={() => !composing.current}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!plan || !!plan.refused} onClick={make}>Make zip</Button></>}>
    <Field label="Name" value={name} error={wrong || undefined} trailing={<span class="zip-ending">.zip</span>} onEnter={make}
      onInput={(v) => { setName(v); setWrong(""); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(v) => { composing.current = false; setName(v); }} />
    <div class="zip-plan" role="status">
      {failed ? <p class="zip-warn"><Icon name="warn" size={14} /><span>{failed}</span><Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></p>
        : !plan ? <p><Spinner /><span>Looking through what goes in{seen ? `: ${countFiles(seen)} so far` : "…"}</span></p>
        : plan.refused ? <p class="zip-warn"><Icon name="warn" size={14} /><span>{plan.refused} Nothing was made.</span></p>
        : <><p><Icon name="box" size={14} /><span><strong>{empty ? "Only empty folders" : countFiles(plan.files)}</strong>{empty ? "" : `, ${sizeWords(plan.bytes)} before packing`}</span></p>
          {left && <p class="muted">{left}</p>}</>}
    </div>
    <p class="zip-small">{folder ? `Goes in “${leaf(folder)}”, beside ${items.length === 1 ? "it" : "them"}.` : "Goes in the workspace folder."} {limitWords}</p>
  </Dialog>;
}
