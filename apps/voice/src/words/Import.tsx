// Bringing in a list: a file, or lines that were pasted. What would change is said before anything does.
import { useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, TextArea } from "@mini/kit";
import { merged, readList, type AllWords, type Merge } from "./file";

const FILE_MAX = 512 * 1024;
const n = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : "");
const list = (parts: string[]) => { const p = parts.filter(Boolean); return p.length > 1 ? `${p.slice(0, -1).join(", ")} and ${p.at(-1)}` : p[0] ?? ""; };

export function ImportWords({ now, onAdd, onClose }: { now: AllWords; onAdd: (m: Merge) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const m = useMemo(() => (text.trim() ? merged({ fixes: now.fixes, terms: [...now.terms], snippets: [...now.snippets] }, readList(text)) : null), [text, now]);
  const open = async (f: File | undefined) => {
    setErr("");
    if (!f) return;
    if (f.size > FILE_MAX) { setErr("That file is too big for a list of words."); return; }
    try { const read = await f.text(); if (read.includes("\u0000")) setErr("That is not a text or CSV file."); else setText(read); } catch { setErr("That file could not be read."); }
  };
  const can = !!m && m.added + m.changed > 0;
  const add = async () => { if (!m || !can || busy) return; setBusy(true); setErr(""); const ok = await onAdd(m).catch(() => false); setBusy(false); if (ok) onClose(); else setErr("That could not be saved. Try again."); };
  return (
    <Dialog width={520} title="Bring in a list" sub="A file from here, a CSV, or names one on each line." typed={text} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!can || busy} busy={busy} onClick={() => void add()}>{can && m ? `Add ${m.added + m.changed}` : "Add"}</Button></>}>
      <div class="wx-import">
        <TextArea label="Paste it here" rows={6} value={text} onInput={(t) => { setErr(""); setText(t); }} placeholder={"Priya Sharma\nKubernetes\nmini max -> MiniMax"} />
        <div class="btns"><Button size="sm" icon="upload" onClick={() => file.current?.click()}>Choose a file…</Button>
          <input ref={file} type="file" hidden accept=".csv,.txt,.tsv,text/csv,text/plain" aria-label="Choose a list" onChange={(e) => { const el = e.currentTarget; void open(el.files?.[0]).then(() => { el.value = ""; }); }} /></div>
        {m && <p class="sub" role="status">{list([n(m.added, "is new", "are new"), n(m.changed, "gets a new spelling or text", "get a new spelling or text"), n(m.same, "is there already", "are there already"), n(m.left, "cannot be used", "cannot be used")]) || "Nothing here can be used."}{can ? ". Nothing you have is taken out." : ""}</p>}
        {err && <Banner tone="danger">{err}</Banner>}
      </div>
    </Dialog>
  );
}
