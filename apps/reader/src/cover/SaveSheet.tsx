// Cover details in a PDF: the last step. The copy is made and looked through before anything can be saved, so what the sheet says is
// what was found, not what is hoped.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, LinkButton, Spinner } from "@mini/kit";
import { pageList } from "./covers";
import type { CoverDesk } from "./desk";
import { Halted } from "./make";
import type { CoverSave, Ready } from "./open";

const pagesOf = (n: readonly number[]) => `${n.length === 1 ? "Page" : "Pages"} ${pageList(n)}`;
export const checkedLine = (n: number, elsewhere = false): string => (elsewhere ? "Checked: what you covered is gone from every place you covered it." : n === 1 ? "Checked: the covered detail can’t be found in the copy." : `Checked: none of the ${n} covered details can be found in the copy.`);
const and = (all: readonly string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? "");

export function SaveSheet({ desk, to, onClose, onDone }: { desk: CoverDesk; to: CoverSave; onClose(): void; onDone(): void }) {
  const [step, setStep] = useState<{ what: "pages" | "check"; page: number }>({ what: "pages", page: 1 }), [copy, setCopy] = useState<Ready | null>(null), [problem, setProblem] = useState<string>();
  const [name, setName] = useState(""), [saving, setSaving] = useState(false), [saved, setSaved] = useState<{ name: string; path: string | null } | null>(null), [round, setRound] = useState(0), seen = useRef(true), total = desk.deps.pages, n = desk.covers.length;
  useEffect(() => {
    let stop = false;
    setCopy(null); setProblem(undefined); setStep({ what: "pages", page: 1 });
    to.make((what, page) => { if (!stop) setStep({ what, page }); }, () => stop).then((c) => { if (stop) return; setCopy(c); setName(() => c.name.replace(/\.pdf$/i, "")); }, (e) => { if (!stop && !(e instanceof Halted)) setProblem((e as Error)?.message || "A covered copy could not be made. Nothing was saved."); });
    return () => { stop = true; };
  }, [round]);
  useEffect(() => () => { seen.current = false; }, []);
  const as = `${name.trim() || "Covered copy"}.pdf`, tells = copy ? to.tells(as, copy.looks) : undefined, download = to.folder === null || !!copy?.large;
  const save = async (down = download) => {
    if (!copy) return;
    setSaving(true); setProblem(undefined);
    try { const done = await to.save(copy, as, down); desk.saved(); if (seen.current) setSaved(done); } catch (e) { if (seen.current) setProblem((e as Error)?.message || "The copy could not be saved."); }
    if (seen.current) setSaving(false);
  };
  if (saved) {
    const { path } = saved;
    return (
      <Dialog title={path ? "Your covered copy is saved" : "Your covered copy is downloading"} width={460} onClose={onDone} class="cover-dialog" footer={<><Button kind={path ? "ghost" : "primary"} onClick={onDone}>Done</Button>{path && <Button kind="primary" onClick={() => { onDone(); to.open(path); }}>Open the copy</Button>}</>}>
        <p class="cover-file"><Icon name="file" size={18} /><span><b>{saved.name}</b><span class="muted">{path ? `${to.folder ? `In ${to.folder}, beside` : "Beside"} the original, which is as it was.` : "Look in your downloads. The original is as it was."}</span></span></p>
        <p class="cover-checked"><Icon name="check" size={15} /><span>{checkedLine(n, !!copy?.still.length)}</span></p>
      </Dialog>
    );
  }
  if (!copy) {
    return (
      <Dialog title="Save a covered copy" width={480} onClose={onClose} class="cover-dialog" footer={<Button kind="ghost" onClick={onClose}>{problem ? "Close" : "Stop"}</Button>}>
        {problem ? <ErrorNote error={problem} /> : <p class="cover-making" role="status"><Spinner size={14} label="" /><span>{step.what === "check" ? "Looking through the copy for anything you covered…" : `Making the copy, page ${step.page} of ${total}…`}</span></p>}
      </Dialog>
    );
  }
  const way = desk.otherWays()[0], own = copy.pictures.filter((p) => !copy.also.includes(p));
  return (
    <Dialog title="Save a covered copy" width={480} onClose={saving ? undefined : onClose} class="cover-dialog"
      footer={<><Button kind="ghost" disabled={saving} onClick={onClose}>Keep covering</Button><Button kind="primary" disabled={saving || !!tells} onClick={() => void save()}>{saving ? <><Spinner size={12} label="" /> Saving…</> : download ? "Download the copy" : "Save a covered copy"}</Button></>}>
      <p class="cover-checked"><Icon name="check" size={15} /><span>{checkedLine(n, copy.still.length > 0)}</span></p>
      {copy.still.slice(0, 3).map((s) => <p key={s.text} class="cover-warn"><Icon name="warn" size={15} /><span>“{s.text}” still shows on {s.pages.length === 1 ? "page" : "pages"} {pageList(s.pages)}, where you did not cover it. <LinkButton onClick={() => { desk.coverName(s.text); setRound((r) => r + 1); }}>Cover it there too</LinkButton></span></p>)}
      {!copy.still.length && way && <p class="cover-warn"><Icon name="info" size={15} /><span>“{way.text}” still shows in {way.count === 1 ? "one place" : `${way.count} places`}. <LinkButton onClick={() => { desk.coverName(way.text); setRound((r) => r + 1); }}>Cover it too</LinkButton></span></p>}
      <Field label="Name" value={name} onInput={setName} trailing={<span class="muted">.pdf</span>} disabled={saving} />
      {tells ? <p class="cover-warn" role="alert"><Icon name="warn" size={15} /><span>This name still says “{tells}”, which you covered. Choose another.</span></p>
        : <p class="cover-small">{copy.renamed ? "The original’s name has a covered detail in it, so this one leaves it out. " : ""}{to.folder === null ? "The copy is downloaded, as this PDF is not in your workspace." : copy.large ? "The copy is downloaded, as it is too large to be saved beside the original." : `Goes ${to.folder ? `in ${to.folder}, ` : ""}beside the original, which stays as it is.`}</p>}
      <ul class="cover-facts">
        <li><Icon name="image" size={14} /><span>{pagesOf(own.length ? own : copy.pictures)} {(own.length || copy.pictures.length) === 1 ? "becomes a picture, so its" : "become pictures, so their"} text looks the same but can’t be edited. The words you left can still be searched.{own.length > 0 && copy.also.length > 0 ? ` To be safe, ${copy.also.length === 1 ? "page" : "pages"} ${pageList(copy.also)} ${copy.also.length === 1 ? "becomes one" : "become pictures"} too.` : ""}</span></li>
        {copy.buried.length > 0 && <li><Icon name="eyeoff" size={14} /><span>{pagesOf(copy.buried)} already had words hidden under something drawn over them. They are gone from the copy too.</span></li>}
        {copy.left.length > 0 && <li><Icon name="trash" size={14} /><span>Also left out: {and(copy.left)}.</span></li>}
        {to.locked && <li><Icon name="lock" size={14} /><span>The original asks for a password. The copy does not.</span></li>}
      </ul>
      {problem && <><ErrorNote error={problem} />{!download && <Button size="sm" icon="download" onClick={() => void save(true)}>Download it instead</Button>}</>}
    </Dialog>
  );
}
