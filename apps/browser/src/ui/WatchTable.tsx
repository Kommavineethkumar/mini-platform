// The panel of a table that Mini keeps up to date (docs/design/page-tables.md): which file it is in, what came of the last look, why it is
// paused if it is and what can be done about that, and how often Mini looks. It is opened where another watch has its form.
import { Button, Dialog, Icon, Popover, SettingRow, Select, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { displayHost } from "../core/url";
import { tabs } from "../state";
import { activate, openTab, useOcclusion } from "../tabActions";
import { everyWords } from "../watch/core/cadence";
import { dayWords, sentence } from "../watch/core/list";
import { hostName } from "../watch/core/page";
import { fileName, type TableLink } from "../watch/table/link";
import type { ShownWatch } from "../watch/worker";
import { checkNow, goOnTable, openTableFile, pointTable, removeWatch, setPace, tableAsk, watched } from "../watchPages";
import { SiteTile } from "./common";
import { PACES } from "./KeepTable";
import { Choose } from "./WatchLog";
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
  // A file that was moved or renamed: the person shows where it is.
  const opener = useRef<HTMLDivElement>(null), [at, setAt] = useState<{ x: number; y: number } | null>(null), [no, setNo] = useState("");
  const choose = () => { const r = opener.current?.getBoundingClientRect(); setNo(""); if (r) setAt({ x: r.left, y: r.bottom + 4 }); };
  const chosen = () => { setAt(null); opener.current?.querySelector("button")?.focus({ preventScroll: true }); };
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
      <div class="wt-page"><SiteTile url={w.url} title={w.title} size={20} /><div><b dir="auto">{w.table?.name || w.title}</b><span class="muted">{`${w.title && w.title !== w.table?.name && w.title !== displayHost(w.url) ? `${w.title} · ` : ""}${displayHost(w.url) || hostName(w.url)}`}</span></div></div>
      {stopped && (
        <div class="wd-now wt-held" data-tone="warn" role="status"><Icon name="warn" size={15} /><div>
          <p>{`Paused. ${held.words}`}</p>
          <p class="muted">{held.lost ? "If you moved or renamed it, show Mini where it is. What you wrote in it stays." : "Nothing was written since, and nothing in your file was lost."}</p>
          {no && <p role="alert">{no}</p>}
          <div class="wt-acts" ref={opener}>
            {held.lost && <Button size="sm" kind="primary" disabled={busy} haspopup="dialog" expanded={!!at} onClick={choose}>Choose the file…</Button>}
            <Button size="sm" onClick={page}>Open the page</Button>
            <Button size="sm" disabled={busy} onClick={run(() => goOnTable(w, held.anyway === true))}>{held.anyway ? "Go on with the page as it is now" : "Try again"}</Button>
          </div>
        </div></div>
      )}
      {at && <Popover role="dialog" modal x={at.x} y={at.y} width={300} label="Choose the file" onClose={chosen}>
        <Choose what="tables" about="Only a file with this table’s rows can be chosen." none="No CSV file in this workspace." onPick={(c) => { chosen(); if ("path" in c) run(async () => { const said = await pointTable(w, c.path); if (alive.current) setNo(said); })(); }} />
      </Popover>}
      <SettingRow first title={link ? fileName(link.path) : "The file"} sub={!link ? "It could not be found." : held?.wait ? held.words : saidWords(link, now)}
        control={<div class="wt-acts">{busy && <Spinner size={12} />}{!stopped && <Button size="sm" disabled={busy} onClick={run(() => checkNow(w))}>Update now</Button>}{link && <Button size="sm" label={`Open ${fileName(link.path)}`} onClick={() => { close(); openTableFile(link.path); }}>Open</Button>}</div>} />
      <SettingRow title="Look at the page" sub={w.checkedSays} control={<Select ariaLabel="How often Mini looks at the page" value={every} disabled={busy} onChange={(v) => void setPace(w, Number(v))} options={paces.map(([value, label]) => ({ value, label }))} />} />
      {!!link?.key.length && <SettingRow title="Rows go by" sub={`${link.key.map((k) => `“${k}”`).join(" and ")}. A row with another ${link.key.length > 1 ? "pair of these" : "one"} is a new row.`} />}
    </Dialog>
  );
}
