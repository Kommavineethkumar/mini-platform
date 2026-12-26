// PDFs of the workspace folder that are not in the library yet, to put aside to read. Only names are read; none is opened.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, SearchField, Spinner } from "@mini/kit";
import type { ListFolder } from "../home/FolderList";
import { matching, type FoundPdf } from "../home/folderPdfs";
import { basename, byPath, newestFirst } from "../policy";
import { pdfs } from "./model";

const ROWS = 200;

export function AddPdfs({ list, known, onAdd, onClose }: { list: ListFolder; known: readonly string[]; onAdd(list: { path: string; title: string }[]): void; onClose(): void }) {
  const [read, setRead] = useState<{ found: FoundPdf[]; cut: boolean } | null>(null), [failed, setFailed] = useState(false), [tries, setTries] = useState(0);
  const [typed, setTyped] = useState(""), [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    setFailed(false);
    list(() => live).then(({ pdfs: found, cut }) => { if (live) setRead({ found: [...found].sort((a, b) => newestFirst(a, b) || byPath(a.path, b.path)), cut }); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [tries]);
  const have = useMemo(() => new Set(known), [known.join("\n")]);
  const others = read?.found.filter((p) => !have.has(p.path)) ?? [], rows = matching(others, typed);
  const titleOf = (p: string) => basename(p).replace(/\.pdf$/i, "");
  return (
    <Dialog title="Add PDFs to read" sub="From your workspace folder, the newest first." width={460} typed={[...picked]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!picked.size} onClick={() => onAdd(others.filter((p) => picked.has(p.path)).map((p) => ({ path: p.path, title: titleOf(p.path) })))}>{picked.size ? `Add ${pdfs(picked.size)}` : "Add"}</Button></>}>
      <div class="lib-form">
        {failed ? <p role="alert">Couldn’t look in your folder. <Button size="sm" onClick={() => setTries((n) => n + 1)}>Try again</Button></p>
          : !read ? <p class="folder-line" role="status"><Spinner size={12} label="" />Looking in your folder…</p>
            : !others.length ? <p>Every PDF in your folder is in your library already.</p> : <>
              {others.length > 8 && <SearchField label="Find by name" value={typed} onInput={setTyped} width="100%" />}
              {rows.length ? <ul class="lib-add">{rows.slice(0, ROWS).map((p) => <li key={p.path}><Checkbox checked={picked.has(p.path)} label={titleOf(p.path)} sub={p.path.includes("/") ? p.path.slice(0, p.path.lastIndexOf("/")) : undefined}
                onChange={(v) => setPicked((was) => { const next = new Set(was); if (v) next.add(p.path); else next.delete(p.path); return next; })} /></li>)}</ul> : <p role="status">No PDF has these words in its name.</p>}
              {(rows.length > ROWS || read.cut) && <p class="hint">{rows.length > ROWS ? `The first ${ROWS} of ${rows.length}. Type part of a name to find the others.` : "Your folder is very large, so not every PDF is listed."}</p>}
            </>}
      </div>
    </Dialog>
  );
}
