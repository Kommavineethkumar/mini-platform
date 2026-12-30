// Draw on the pages: the last step, a new PDF with the marks in its pages. It says where the copy goes and under what name first.
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, Spinner } from "@mini/kit";
import type { DrawDesk } from "./desk";
import { markedPages } from "./marks";
import type { CopyTo } from "./open";

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
export function SaveCopy({ desk, to, onClose }: { desk: DrawDesk; to: CopyTo; onClose(): void }) {
  const base = to.name.replace(/\.pdf$/i, ""), [name, setName] = useState(base), [saving, setSaving] = useState(false), [problem, setProblem] = useState<string>();
  const [stands, setStands] = useState<{ stop?: string; signed?: boolean } | null>(null), [saved, setSaved] = useState<{ name: string; path: string | null } | null>(null);
  useEffect(() => { let live = true; to.check().then((c) => { if (live) setStands(c); }, () => { if (live) setStands({}); }); return () => { live = false; }; }, [to]);
  const save = async (download = false) => {
    setSaving(true); setProblem(undefined);
    try { const done = await to.save(`${name.trim() || base}.pdf`, download); desk.saved(); setSaved(done); }
    catch (e) { setProblem((e as Error)?.message || "The copy could not be saved. Your marks are still here."); }
    setSaving(false);
  };
  if (saved) {
    const { path } = saved;
    return (
      <Dialog title={path ? "Your marked copy is saved" : "Your marked copy is downloading"} width={460} onClose={onClose} class="draw-dialog"
        footer={<><Button kind={path ? "ghost" : "primary"} onClick={onClose}>Done</Button>{path && <Button kind="primary" onClick={() => { onClose(); to.open(path); }}>Open the copy</Button>}</>}>
        <p class="draw-saved mini-settle-sm"><Icon name="file" size={18} /><span><b>{saved.name}</b><span class="muted">{path ? `${to.folder ? `In ${to.folder}, beside` : "Beside"} the original, which is as it was.` : "Look in your downloads. The original is as it was."}</span></span></p>
      </Dialog>
    );
  }
  const here = desk.marks.filter((m) => m.page <= to.pages), pages = markedPages(here).length, gone = desk.marks.length - here.length;
  return (
    <Dialog title="Save a marked copy" sub={`${plural(here.length, "mark")} on ${plural(pages, "page")}`} width={480} onClose={saving ? undefined : onClose} class="draw-dialog"
      footer={<><Button disabled={saving} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={saving || !stands || !!stands.stop || !here.length} onClick={() => void save()}>{saving ? <><Spinner size={12} label="" /> Saving…</> : "Save a marked copy"}</Button></>}>
      {stands?.stop ? <p class="draw-warn" role="status"><Icon name="warn" size={15} /><span>{stands.stop}</span></p> : <>
        {stands?.signed && <p class="draw-warn"><Icon name="warn" size={15} /><span>Someone has signed this PDF with a certificate. Their signature will show that the copy was changed after they signed. The original stays as it is.</span></p>}
        {gone > 0 && <p class="draw-warn" role="status"><Icon name="warn" size={15} /><span>{gone === 1 ? "One mark is on a page this PDF no longer has. It is kept, but is not in the copy." : `${gone} marks are on pages this PDF no longer has. They are kept, but are not in the copy.`}</span></p>}
        <Field label="Name" value={name} onInput={setName} trailing={<span class="muted">.pdf</span>} disabled={saving} />
        <p class="draw-note">{to.folder === null ? "The copy is downloaded, as this PDF is not in your workspace." : `Goes ${to.folder ? `in ${to.folder}, ` : ""}beside the original, which stays as it is.`} Marks in a copy can no longer be moved or erased.</p>
      </>}
      {problem && <><ErrorNote error={problem} />{to.folder !== null && <Button size="sm" icon="download" onClick={() => void save(true)}>Download it instead</Button>}</>}
    </Dialog>
  );
}
