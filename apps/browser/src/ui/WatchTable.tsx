// The panel of a table that Mini keeps up to date (docs/design/page-tables.md): which file it is in, what came of the last look, why it is
// paused if it is and what can be done about that, and how often Mini looks. It is opened where another watch has its form.
import { Button, Dialog, Icon, SettingRow, Select, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { displayHost } from "../core/url";
import { tabs } from "../state";
import { activate, openTab, useOcclusion } from "../tabActions";
import { everyWords } from "../watch/core/cadence";
import { dayWords, sentence } from "../watch/core/list";
import { hostName } from "../watch/core/page";
import { fileName, type TableLink } from "../watch/table/link";
import type { ShownWatch } from "../watch/worker";
import { checkNow, goOnTable, openTableFile, removeWatch, setPace, tableAsk, watched } from "../watchPages";
import { SiteTile } from "./common";
import { PACES } from "./KeepTable";
import "./Watch.css";

export function WatchTable() {
  const w = watched.value.find((x) => x.id === tableAsk.value && x.table);
  useEffect(() => { if (!w) tableAsk.value = null; }, [!w]);
  return w ? <Panel key={w.id} w={w} /> : null;
}

const many = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
/** "Changed today at 16:58: 2 rows changed, 1 new, 1 not on the page any more." */
export function saidWords(l: Pick<TableLink, "said" | "changedAt" | "at">, now: number): string {
  const s = l.said, what = s ? [s.changed && `${many(s.changed, "row")} changed`, s.added && `${s.added} new`, s.gone && `${s.gone} not on the page any more`, s.back && `${s.back} back`, s.kept && `${many(s.kept, "cell")} left as you wrote ${s.kept === 1 ? "it" : "them"}`].filter(Boolean).join(", ") : "";
  return what && l.changedAt ? `Changed ${dayWords(l.changedAt, now, true)}: ${what}.` : "Nothing has changed on the page yet.";
}

function Panel({ w }: { w: ShownWatch }) {
  useOcclusion(true, "watch-table");
  const [busy, setBusy] = useState(false), alive = useRef(true), now = Date.now();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = (work: () => Promise<unknown>) => () => { setBusy(true); void work().finally(() => { if (alive.current) setBusy(false); }); };
  const close = () => { tableAsk.value = null; };
  const link = w.file, held = link?.held, stopped = !!held && !held.wait, every = String(w.every);
  const paces = PACES.some(([v]) => v === every) ? PACES : [...PACES, [every, sentence(everyWords(w.every))] as const];
  const page = () => { close(); const open = tabs.peek().tabs.find((t) => t.url === w.url && !t.private && !t.snoozedUntil); void (open ? activate(open.id) : openTab(w.url)); };
  return (
    <Dialog title="Table kept up to date" width={460} onClose={close} class="wd"
      footer={<>
        <Button kind="danger" disabled={busy} onClick={run(async () => { if (await removeWatch(w)) close(); })}>Stop</Button>
        <span style={{ flex: 1 }} />
        <Button kind="primary" onClick={close}>Done</Button>
      </>}>
      <div class="wd-page"><SiteTile url={w.url} title={w.title} size={20} /><div><b dir="auto">{w.table?.name || w.title}</b><span class="muted">{`${w.title && w.title !== w.table?.name && w.title !== displayHost(w.url) ? `${w.title} · ` : ""}${displayHost(w.url) || hostName(w.url)}`}</span></div></div>
      {stopped && (
        <div class="wd-now wt-held" data-tone="warn" role="status"><Icon name="warn" size={15} /><div>
          <p>{`Paused. ${held.words}`}</p>
          <p class="muted">Nothing was written since, and nothing in your file was lost.</p>
          <div class="wt-acts">
            <Button size="sm" onClick={page}>Open the page</Button>
            <Button size="sm" disabled={busy} onClick={run(() => goOnTable(w, held.anyway === true))}>{held.anyway ? "Go on with the page as it is now" : "Try again"}</Button>
          </div>
        </div></div>
      )}
      <SettingRow first title={link ? fileName(link.path) : "The file"} sub={!link ? "It could not be found." : held?.wait ? held.words : saidWords(link, now)}
        control={<div class="wt-acts">{busy && <Spinner size={12} />}{!stopped && <Button size="sm" disabled={busy} onClick={run(() => checkNow(w))}>Update now</Button>}{link && <Button size="sm" label={`Open ${fileName(link.path)}`} onClick={() => { close(); openTableFile(link.path); }}>Open</Button>}</div>} />
      <SettingRow title="Look at the page" sub={w.checkedSays} control={<Select ariaLabel="How often Mini looks at the page" value={every} disabled={busy} onChange={(v) => void setPace(w, Number(v))} options={paces.map(([value, label]) => ({ value, label }))} />} />
      {!!link?.key.length && <SettingRow title="Rows go by" sub={`${link.key.map((k) => `“${k}”`).join(" and ")}. A row with another ${link.key.length > 1 ? "pair of these" : "one"} is a new row.`} />}
    </Dialog>
  );
}
