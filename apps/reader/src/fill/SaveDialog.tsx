// Fill in and sign: the last step. It says what will be saved, where and under what name, and anything worth knowing first.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, LinkButton, Spinner, Toggle } from "@mini/kit";
import type { FillDesk } from "./desk";
import { DETAIL_NAMES } from "./details";
import { stillEmpty } from "./fields";

export interface SaveTo {
  /** The folder in words, or null for a PDF from the computer, whose copy is downloaded. */
  folder: string | null;
  name: string;
  save(o: { name: string; fixed: boolean; download?: boolean }): Promise<{ name: string; path: string | null }>;
  open(path: string): void;
  learns(): Promise<boolean>;
  setLearns(on: boolean): void;
}
export function SaveDialog({ desk, to, onClose, onDone }: { desk: FillDesk; to: SaveTo; onClose(): void; onDone(): void }) {
  const [name, setName] = useState(to.name.replace(/\.pdf$/i, "")), [fixed, setFixed] = useState(false), [learn, setLearn] = useState<boolean | null>(null);
  const [state, setState] = useState<"ask" | "saving">("ask"), [problem, setProblem] = useState<string>(), [saved, setSaved] = useState<{ name: string; path: string | null } | null>(null);
  const more = useMemo(() => desk.learns(), [desk]), needed = stillEmpty(desk.fields, desk.filled).filter((f) => f.required);
  useEffect(() => { void to.learns().then(setLearn); }, []);
  const save = async (download = false) => {
    setState("saving"); setProblem(undefined);
    try {
      const done = await to.save({ name: `${name.trim() || to.name.replace(/\.pdf$/i, "")}.pdf`, fixed, download });
      if (learn) await desk.remember(more);
      desk.saved();
      setSaved(done);
    } catch (e) { setProblem((e as Error)?.message || "The copy could not be saved. What you filled in is still here."); }
    setState("ask");
  };
  if (saved) {
    const { path } = saved;
    return (
      <Dialog title={path ? "Your filled copy is saved" : "Your filled copy is downloading"} width={460} onClose={onDone} class="fill-dialog"
        footer={<><Button kind={path ? "ghost" : "primary"} onClick={onDone}>Done</Button>{path && <Button kind="primary" onClick={() => { onDone(); to.open(path); }}>Open the copy</Button>}</>}>
        <p class="fill-saved"><Icon name="file" size={18} /><span><b>{saved.name}</b><span class="muted">{path ? `${to.folder ? `In ${to.folder}, beside` : "Beside"} the original, which is as it was.` : "Look in your downloads. The original is as it was."}</span></span></p>
      </Dialog>
    );
  }
  return (
    <Dialog title="Save a filled copy" width={480} onClose={state === "saving" ? undefined : onClose} class="fill-dialog"
      footer={<><Button kind="ghost" disabled={state === "saving"} onClick={onClose}>Keep filling in</Button><Button kind="primary" disabled={state === "saving" || (!desk.dirty && !desk.filled.items.length && !Object.keys(desk.filled.values).length)} onClick={() => void save()}>{state === "saving" ? <><Spinner size={12} label="" /> Saving…</> : "Save a filled copy"}</Button></>}>
      {needed.length > 0 && <p class="fill-warn"><Icon name="info" size={15} /><span>{needed.length === 1 ? `“${needed[0]?.label || "One box"}” has to be filled in and is still empty.` : `${needed.length} boxes that have to be filled in are still empty.`} <LinkButton onClick={() => { const f = needed[0]; onClose(); if (f) desk.goTo({ page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, field: f }); }}>Show me</LinkButton></span></p>}
      {desk.signed && <p class="fill-warn"><Icon name="warn" size={15} /><span>Someone has signed this PDF with a certificate. Their signature will show that the copy was changed after they signed. The original stays as it is.</span></p>}
      <Field label="Name" value={name} onInput={setName} trailing={<span class="muted">.pdf</span>} disabled={state === "saving"} />
      <p class="fill-note">{to.folder === null ? "The copy is downloaded, as this PDF is not in your workspace." : `Goes ${to.folder ? `in ${to.folder}, ` : ""}beside the original, which stays as it is.`}</p>
      {more.length > 0 && learn !== null && <label class="fill-choice"><Toggle on={learn} onChange={(v) => { setLearn(v); to.setLearns(v); }} label="Remember these for next time" /><span><b>Remember for the next form</b><span class="muted">{more.map((d) => `${DETAIL_NAMES[d.kind]}: ${d.value.replace(/\n/g, ", ")}`).join(" · ")}. Kept on this device only.</span></span></label>}
      {desk.hasFields && !desk.signed && <details class="set-disc fill-more"><summary>More options</summary><label class="fill-choice"><Toggle on={fixed} onChange={setFixed} label="Fix the answers in place" /><span><b>Fix the answers in place</b><span class="muted">The boxes become part of the page, so the answers are not easily changed.</span></span></label></details>}
      {problem && <><ErrorNote error={problem} />{to.folder !== null && <Button size="sm" icon="download" onClick={() => void save(true)}>Download it instead</Button>}</>}
    </Dialog>
  );
}
