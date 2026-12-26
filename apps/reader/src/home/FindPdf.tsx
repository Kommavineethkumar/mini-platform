// "Find it": where is the PDF that used to be here? The very same file, when it is in the folder under another name, is offered
// first with one press; else the person picks it from the PDFs of the folder. Nothing changes until they do, and it can be undone.
import { useState } from "preact/hooks";
import { Button, Dialog, Icon, Spinner } from "@mini/kit";
import { onRowKey } from "../labs/PanelShell";
import { folderLabel } from "../openPdfs";
import { basename } from "../policy";
import { SearchField } from "../SearchField";
import { matching } from "./folderPdfs";
import "../labs/labs.css";
import "./home.css";
import type { HomeApi } from "./useHome";

/** Rows drawn; the search narrows a longer list. */
const ROWS = 60;

export function FindPdf({ home, excerpts }: { home: HomeApi; excerpts: number }) {
  const { hunt } = home;
  const [query, setQuery] = useState("");
  const [putting, setPutting] = useState(false);
  if (!hunt) return null;
  const pick = async (path: string) => { if (putting) return; setPutting(true); await home.isHere(path); setPutting(false); };
  const same = hunt.pdfs.find((p) => p.path === hunt.same), found = matching(hunt.pdfs.filter((p) => p !== same), query), shown = found.slice(0, ROWS);
  const goes = excerpts > 0 ? `Its ${excerpts === 1 ? "excerpt goes" : `${excerpts} excerpts go`} with it.` : "What you kept in it goes with it.";
  const list = <>
    {hunt.pdfs.length > 8 && <SearchField label="Search the PDFs" placeholder="Search by name or folder" value={query} onInput={setQuery} />}
    <ul class="find-pdf-list" onKeyDown={onRowKey}>
      {shown.map((p) => <li key={p.path}>
        <button type="button" class="labs-row" data-row="" disabled={putting} onClick={() => void pick(p.path)}>
          <Icon name="doc" size={14} /><span class="find-pdf-name">{basename(p.path)}<small>{folderLabel(p.path)}</small></span>
        </button>
      </li>)}
    </ul>
    <p class="find-pdf-note" role="status">{!found.length ? "No PDF has these words in its name or folder." : found.length > ROWS ? `The first ${ROWS} of ${found.length}. Search to see fewer.` : hunt.cut ? "Your folder is very large, so not every PDF is listed." : ""}</p>
  </>;
  return (
    <Dialog title={`Find ${basename(hunt.path)}`} sub={goes} width={480} onClose={home.stopFinding} footer={<Button kind="ghost" onClick={home.stopFinding}>Cancel</Button>}>
      {hunt.busy ? <p class="find-pdf-wait" role="status"><Spinner size={12} />Looking in your workspace folder…</p>
        : hunt.failed ? <p role="alert">Couldn’t look in your workspace folder. <Button size="sm" onClick={() => home.find(hunt.path)}>Try again</Button></p>
        : !hunt.pdfs.length ? <p>There is no other PDF in your workspace folder. Put the file back there, then try again.</p>
        : <>
          {same && <div class="find-pdf-same">
            <Icon name="doc" size={16} />
            <span class="find-pdf-name"><b>{basename(same.path)}</b><small>The same file, in {folderLabel(same.path)}</small></span>
            <Button kind="primary" disabled={putting} onClick={() => void pick(same.path)}>Use this one</Button>
          </div>}
          {!same ? <><p class="find-pdf-ask">Choose the PDF it is now.</p>{list}</>
            : hunt.pdfs.length > 1 && <details class="more-opts find-pdf-more"><summary>Choose another PDF</summary>{list}</details>}
        </>}
    </Dialog>
  );
}
