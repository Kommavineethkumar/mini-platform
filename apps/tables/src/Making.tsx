// The dialogs around a table that is not a file yet, and the one that says why a file's rows or columns cannot be changed.
import { Button, Dialog, Field, Segmented } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Place } from "./api";
import type { OpenFile } from "./desk";
import { fileNameOf, type Source } from "./made";
import { copyName } from "./policy";
import { useSaveFolder } from "./SaveFolder";
import { count } from "./words";

/** Where a table from a page was read, and when. The address is text: it is not a link. */
export function madeLine(s: Source, rows: number): string {
  const day = new Date(s.at), when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(day);
  return `From ${s.title ? `“${s.title}”${s.site ? ` on ${s.site}` : ""}` : s.site}, read ${when}.${s.part ? ` The page has more than the ${count(rows, "row")} here.` : ""}`;
}

type Kind = "csv" | "xlsx";
/** Asks for a name in the workspace. The kind of file is a choice with a good answer already made. */
export function MadeDialog({ file, disk, save, onClose }: { file: OpenFile; disk: Place["disk"]; save: (name: string) => Promise<{ ok: true; path: string } | { ok: false; words: string }>; onClose: () => void }) {
  const [name, setName] = useState(() => fileNameOf(file.name)), [kind, setKind] = useState<Kind>("csv"), [busy, setBusy] = useState(false), [error, setError] = useState("");
  // The name it has is only a start: the first key replaces it.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const frame = requestAnimationFrame(() => box.current?.querySelector("input")?.select()); return () => cancelAnimationFrame(frame); }, []);
  const go = async () => {
    if (busy) return;
    let full: string;
    // A name typed with an ending says which kind it is to be.
    const typed = /\.(csv|xlsx)$/i.exec(name.trim())?.[1]?.toLowerCase();
    try { full = copyName(name, `.${typed ?? kind}`); } catch (e) { setError((e instanceof Error ? e.message : String(e)).replace("the copy", "the table")); return; }
    setBusy(true);
    const r = await save(full);
    setBusy(false);
    if (r.ok) onClose(); else setError(r.words);
  };
  const setUp = useSaveFolder(error, disk, () => void go());
  return (
    <Dialog title="Save table" width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button>{setUp ?? <Button kind="primary" disabled={busy} onClick={() => void go()}>Save table</Button>}</>}>
      <div ref={box}><Field label="Name" value={name} onInput={(v) => { setName(v); setError(""); }} onEnter={() => void go()} error={error || undefined} autoFocus /></div>
      <div class="kind"><Segmented label="Kind of file" value={kind} onChange={(v) => setKind(v as Kind)} items={[{ value: "csv", label: "CSV" }, { value: "xlsx", label: "Excel" }]} /></div>
      <p class="hint">It goes in your workspace folder. {kind === "csv" ? "A CSV file opens in every spreadsheet app." : "An Excel file keeps figures and dates as such."}</p>
    </Dialog>
  );
}

/** Where a press may not read what was copied, the person pastes it here. Cells that are typed instead wait for the button. */
export function PasteDialog({ paste, onClose }: { paste: (plain: string, html: string) => Promise<boolean>; onClose: () => void }) {
  const [error, setError] = useState(""), [typed, setTyped] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const frame = requestAnimationFrame(() => box.current?.focus()); return () => cancelAnimationFrame(frame); }, []);
  const take = (plain: string, html: string) => { paste(plain, html).then((ok) => { if (!ok) setError("There were no cells in that. Copy some cells first, then paste them here."); }, (e: unknown) => setError(e instanceof Error ? e.message : String(e))); };
  const make = () => { if (typed.trim()) take(typed, ""); };
  return (
    <Dialog title="Paste cells" sub="Copy cells in a spreadsheet, a web page or an email, then paste them here." width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button>{typed.trim() && <Button kind="primary" onClick={make}>Make a table</Button>}</>}>
      <textarea ref={box} class="inp paste-box" aria-label="Paste the cells here" placeholder="Paste here" spellcheck={false}
        onPaste={(e) => { if (typed.trim()) return; e.preventDefault(); take(e.clipboardData?.getData("text/plain") ?? "", e.clipboardData?.getData("text/html") ?? ""); }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); make(); } }}
        onInput={(e) => {
          const t = e.currentTarget.value, how = (e as InputEvent).inputType ?? "";
          setError(""); setTyped(t);
          // What is typed is not done at its first letter. Anything that came in one go (dropped, or put there by the system) is.
          if (t.trim() && !typed.trim() && !/^(insertText|insertLineBreak|insertParagraph|insertComposition|insertFromComposition|delete|history)/.test(how)) take(t, "");
        }} />
      {typed.trim() && <p class="hint">One row on each line, with a comma between the cells.</p>}
      {error && <p class="paste-error" role="alert">{error}</p>}
    </Dialog>
  );
}

export function RefusedDialog({ file, canCopy, onCopy, onClose }: { file: OpenFile; canCopy: boolean; onCopy: () => void; onClose: () => void }) {
  return (
    <Dialog title={`Not possible in ${file.name}`} width={420} onClose={onClose}
      footer={canCopy ? <><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={onCopy}>Save a copy as CSV</Button></> : <Button kind="primary" onClick={onClose}>Close</Button>}>
      <p class="refused">{file.refused?.words}</p>
      {canCopy && <p class="hint">In a CSV copy you can change every row and column. It holds this sheet as it reads now, without formulas and colours, and {file.name} stays as it is.</p>}
    </Dialog>
  );
}
