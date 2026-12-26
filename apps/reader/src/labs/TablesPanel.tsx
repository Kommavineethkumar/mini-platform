// "Tables in this PDF" (Labs, `labsCopyTable`): every table found, with its page, size and first cells. Press one to go to it
// and look over its cells. The pages are read from the one on screen outward, and the list fills as they are.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Spinner } from "@mini/kit";
import { lazyPanel } from "../lazyPanel";
import { extractionOrder } from "../reading/extract";
import type { DocState } from "../session";
import { onRowKey, PanelShell } from "./PanelShell";
import { tableSize } from "./TableDialog";
import { readTables, type PageTable } from "./tableReader";
import { turnBox } from "./tables";
import type { LabsApi } from "./useReaderLabs";

const ColumnFigures = lazyPanel(() => import("../tablemath/ColumnFigures").then((m) => m.ColumnFigures));
const TITLE = "Tables in this PDF";
/** Room left above a table that is gone to, as a share of the page. */
const ABOVE = 0.06;

export function TablesPanel({ api, s, narrow }: { api: LabsApi; s: DocState; narrow: boolean }) {
  const { deps } = api, { doc } = deps.session;
  const [got, setGot] = useState<{ tables: PageTable[]; read: number; unread: number }>({ tables: [], read: 0, unread: 0 });
  const [at, setAt] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const order = useMemo(() => extractionOrder(s.pages, s.page), [s.generation]);
  useEffect(() => {
    let stop = false;
    void (async () => {
      const tables: PageTable[] = [];
      let unread = 0;
      for (const [i, n] of order.entries()) {
        if (stop || !doc) return;
        try { tables.push(...await readTables(doc, n)); } catch { unread++; }
        if (stop) return;
        const more = i + 1 < order.length;
        if (!more || (i + 1) % 5 === 0) setGot({ tables: [...tables].sort((a, b) => a.page - b.page || a.nth - b.nth), read: i + 1, unread });
        if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
      }
    })();
    return () => { stop = true; };
  }, [doc, order]);
  const done = got.read >= s.pages, { tables } = got;
  const label = (n: number) => (s.model ?? s.preview)?.pages[n - 1]?.label || String(n);
  const go = (t: PageTable) => {
    setAt(t.id);
    if (narrow) setFolded(true);
    deps.closeFind();
    if (deps.view() === "page" && deps.pages.current) {
      deps.pages.current.scrollToPage(t.page, { y: Math.max(0, turnBox(t.box, s.rotation).y - ABOVE) });
      deps.observe(t.page);
    } else { deps.block.current = null; deps.session.goto(t.page); }
    api.tables.show(t);
  };
  const progress = `Looking for tables… ${got.read} of ${s.pages} pages`;
  const found = `${tables.length} ${tables.length === 1 ? "table" : "tables"}`;
  if (!tables.length) {
    return (
      <PanelShell title={TITLE} region="tables" onClose={api.close}>
        {done ? <>
          <p class="labs-lead" role="status">No tables found in this PDF.</p>
          <p class="labs-note">Reader looks for words that stand in rows and columns. A table that is a picture, or a very small one, is not found.</p>
        </> : <p class="labs-wait"><Spinner size={12} /><span>{progress}</span></p>}
      </PanelShell>
    );
  }
  return (
    <PanelShell title={TITLE} region="tables" onClose={api.close} folded={folded} onUnfold={() => setFolded(false)}
      status={done ? found : `${found} so far`}>
      <ol class="labs-list" aria-label="Tables" onKeyDown={onRowKey}>
        {tables.map((t) => (
          <li key={t.id}>
            <button type="button" class="labs-row" data-row="" aria-current={at === t.id ? "true" : undefined} onClick={() => go(t)}>
              <span class="labs-meta"><span class="tbl-name">{t.rows.find((r) => r.filter(Boolean).length > 1)?.filter(Boolean).join(", ")}</span><span class="labs-page">p. {label(t.page)}</span></span>
              <span class="labs-sub">{tableSize(t.rows)}{t.unsure ? ", columns not certain" : ""}</span>
            </button>
            {api.on.tableMath && <ColumnFigures api={api} table={t} label={label(t.page)} list />}
          </li>
        ))}
      </ol>
      {!done && <p class="labs-wait"><Spinner size={12} /><span>{progress}</span></p>}
      <div class="labs-notes">
        {got.unread > 0 && <p>{got.unread === 1 ? "One page" : `${got.unread} pages`} could not be read.</p>}
        <p>Found by where the words stand, so some may be missed.</p>
      </div>
    </PanelShell>
  );
}
