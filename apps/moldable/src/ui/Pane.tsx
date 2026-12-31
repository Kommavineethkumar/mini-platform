// One object in the inspector: a tab per view that applies to it, and the selected view's content.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, ErrorNote, Icon, IconButton, MenuItem, SETTLE_SM, Skeleton, useSettle } from "@mini/kit";
import { COUNTS_ID, LINE_ID, RAW_ID, TABLE_ID, typeName, type ViewDef, type ViewSpec } from "../core/views";
import { errorText } from "@mini/moldscript";
import { csvText, MARKDOWN_ROWS, markdownText, tableText } from "../core/tableText";
import type { Services } from "../services";
import { numberColumns, type Inspect } from "./BasicViews";
import { toTable } from "./ChartViews";
import { MenuButton } from "./MenuButton";
import type { PaneState } from "./panes";
import { ViewHost } from "./ViewHost";
import { copyChart, fileName, saveBlob, saveChart } from "./chartPicture";

type Built = { spec: ViewSpec } | { error: string };

/** Most view tabs a pane shows; the rest wait under "More views". */
const MAX_TABS = 5;

/** The remembered tab for this type of object, else the first view a person wrote, else Table for a list of records, else a chart for one of numbers or repeating words, else Raw. */
export function defaultView(views: ViewDef[], remembered: string | undefined): ViewDef | undefined {
  return views.find((v) => v.title === remembered) ?? views.find((v) => v.origin === "tool") ?? views.find((v) => v.id === "builtin:drawing") ?? views.find((v) => v.id === TABLE_ID) ?? views.find((v) => v.id === LINE_ID || v.id === COUNTS_ID) ?? views.find((v) => v.id === RAW_ID) ?? views[0];
}

interface Props {
  pane: PaneState; index: number; count: number; services: Services;
  /** Changes when tools are added, changed or removed, so the tabs follow. */
  rev: number;
  onInspect: Inspect; onPin(): void; onClose(): void; onCloseOthers(): void;
}

export function Pane({ pane, index, count, services, rev, onInspect, onPin, onClose, onCloseOthers }: Props) {
  const { session, store } = services;
  const type = typeName(pane.value);
  const views = useMemo(() => session.views.viewsFor(pane.value), [session, pane.value, rev]);
  const [remembered, setRemembered] = useState<string | undefined | null>(null); // null: not read yet
  const [chosen, setChosen] = useState<string | null>(null);
  /** The view that failed here, until another one is picked. */
  const [failed, setFailed] = useState<ViewDef>();
  const [, rebuilt] = useState(0);
  // Another view the person picks settles in the panel; the one a pane opens on does not.
  const panel = useRef<HTMLDivElement>(null);
  useSettle(panel, chosen, SETTLE_SM);
  const cache = useRef(new Map<string, Built>());

  useEffect(() => {
    let live = true;
    store.get<string>(`pref:tab:${type}`).then((t) => live && setRemembered(t)).catch(() => { /* the usual tab, then */ });
    return () => { live = false; };
  }, [store, type]);

  const key = (d: ViewDef) => `${rev}:${d.id}`;
  const wanted = remembered === null ? undefined : views.find((v) => v.id === chosen) ?? defaultView(views, remembered);
  const broken = wanted && "error" in (cache.current.get(key(wanted)) ?? {});
  const shown = broken ? views.find((v) => v.id === RAW_ID) : wanted;
  const built = shown && cache.current.get(key(shown));

  // Views are built only when selected, off the render path, and once per tab.
  useEffect(() => {
    if (!shown || cache.current.has(key(shown))) return;
    const k = key(shown);
    Promise.resolve().then(() => shown.build(pane.value)).then(
      (spec): Built => ({ spec }),
      (e): Built => ({ error: errorText(e) }),
    ).then((result) => {
      // Changed or turned off elsewhere while it drew: that stopped it, not a fault of its own. The next `rev` draws the one of now.
      if (!session.views.list().includes(shown)) return;
      cache.current.set(k, result);
      if ("error" in result && shown.id !== RAW_ID) {
        setFailed(shown);
        if (shown.origin === "tool") session.reportViewError(shown.id, result.error);
      }
      rebuilt((n) => n + 1);
    });
  }, [shown?.id, rev, pane.value]);

  const select = (v: ViewDef) => {
    setChosen(v.id);
    setFailed(undefined);
    void store.set(`pref:tab:${type}`, v.title);
  };
  const tabId = (v: ViewDef) => `mo-${pane.id}-tab-${v.id}`;
  const shownAt = views.findIndex((v) => v.id === shown?.id);
  const onTabKey = (e: KeyboardEvent) => {
    const to = { ArrowRight: shownAt + 1, ArrowLeft: shownAt - 1, Home: 0, End: views.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + views.length) % views.length;
    const view = views[next];
    select(view);
    // The tab may only be drawn after this render (it was under "More views"), so focus it by id once it is.
    requestAnimationFrame(() => document.getElementById(tabId(view))?.focus());
  };

  // What the view holds as a table, in the order and with the search the person has on it.
  const shownRows = useRef<Extract<ViewSpec, { kind: "table" }>["rows"]>();
  const spec = built && "spec" in built ? built.spec : undefined;
  const asTable = !spec ? undefined : spec.kind === "table" ? spec : spec.kind === "bars" || spec.kind === "treemap" || spec.kind === "graph" || spec.kind === "line" ? toTable(spec) : undefined;
  const [said, setSaid] = useState("");
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), 4000); return () => clearTimeout(t); }, [said]);
  const copyTable = async () => {
    if (!asTable) return;
    const rows = shownRows.current ?? asTable.rows;
    setSaid((await services.copy(tableText(asTable.columns, rows))) ? `Copied ${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "row" : "rows"}.` : "Could not copy the table.");
  };
  const copyMarkdown = async () => {
    if (!asTable) return;
    const rows = shownRows.current ?? asTable.rows, n = rows.length;
    const said = n > MARKDOWN_ROWS ? `Copied the first ${MARKDOWN_ROWS} of ${n.toLocaleString("en-US")} rows.` : `Copied ${n} ${n === 1 ? "row" : "rows"} as Markdown.`;
    setSaid((await services.copy(markdownText(asTable.columns, rows, numberColumns(asTable)))) ? said : "Could not copy the table.");
  };
  const saveTable = () => {
    if (!asTable) return;
    const rows = shownRows.current ?? asTable.rows;
    // The mark at the start tells a spreadsheet the file is UTF-8, or it reads "é" as two letters.
    try { saveBlob(new Blob(["\ufeff", csvText(asTable.columns, rows)], { type: "text/csv;charset=utf-8" }), fileName(pane.label, "Table", "csv")); setSaid(`Sent ${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "row" : "rows"} to your downloads.`); } catch { setSaid("Could not save the table."); }
  };

  // The drawing on screen, when the pane shows one: as a table there is none.
  const paneEl = useRef<HTMLElement>(null);
  const chartNow = () => paneEl.current?.querySelector<SVGSVGElement>(".mo-charted svg.mo-chart") ?? null;
  const picture = async (chart: SVGSVGElement, how: "copy" | "save") => {
    const ok = how === "copy" ? await copyChart(chart) : await saveChart(chart, pane.label);
    setSaid(how === "copy" ? (ok ? "Copied the picture." : "Could not copy it here. Save it as a picture instead.") : ok ? "Sent to your downloads." : "Could not make the picture.");
  };

  // Mended and turned on again, there is nothing to say of it.
  const off = failed && session.listTools().find((t) => failed.id === `tool:${t.id}` && !t.enabled && t.error);

  // Past MAX_TABS: the first four, plus the shown view when it sits further along; the rest fold under "More views".
  const folds = views.length > MAX_TABS;
  const tabs = folds ? views.filter((_, i) => i < MAX_TABS - 1 || i === shownAt) : views;
  const folded = folds ? views.filter((v) => !tabs.includes(v)) : [];
  return (
    <section ref={paneEl} class="mo-pane" aria-label={`${pane.label}, pane ${index + 1} of ${count}`} tabIndex={-1} data-pane={pane.id}>
      <header class="mo-pane-head">
        <h2 class="mo-pane-title" title={pane.label}>{pane.label}</h2>
        <span class="mo-pane-type">{type}</span>
        {pane.pinned && <span class="mo-pane-pinned"><Icon name="pin" size={12} /><span class="mo-sr">Kept open</span></span>}
        <span class="mo-spacer" />
        <span class="mo-pane-said" role="status">{said}</span>
        <span class="mo-pane-more">
          <MenuButton iconOnly icon="more" label="More" width={240}>
            {(close) => { const chart = chartNow(); return (
              <>
                <MenuItem icon="pin" shortcut="Alt+P" onClick={() => { close(); onPin(); }}>{pane.pinned ? "Unpin this pane" : "Keep this pane open"}</MenuItem>
                {asTable && <MenuItem icon="copy" onClick={() => { close(); void copyTable(); }}>Copy as a table</MenuItem>}
                {asTable && <MenuItem icon="copy" onClick={() => { close(); void copyMarkdown(); }}>Copy as a Markdown table</MenuItem>}
                {asTable && <MenuItem icon="download" onClick={() => { close(); saveTable(); }}>Save as a CSV file</MenuItem>}
                {chart && <MenuItem icon="image" onClick={() => { close(); void picture(chart, "copy"); }}>Copy as a picture</MenuItem>}
                {chart && <MenuItem icon="download" onClick={() => { close(); void picture(chart, "save"); }}>Save as a picture</MenuItem>}
                {count > 1 && <MenuItem icon="x" onClick={() => { close(); onCloseOthers(); }}>Close other panes</MenuItem>}
              </>
            ); }}
          </MenuButton>
        </span>
        <IconButton icon="x" label="Close pane" shortcut="Alt+W" onClick={onClose} />
      </header>
      <div class="mo-tabbar">
        <div class="mo-tabs" role="tablist" aria-label="Views" onKeyDown={onTabKey}>
          {tabs.map((v) => (
            <button type="button" role="tab" id={tabId(v)} aria-selected={v.id === shown?.id} aria-controls={`mo-${pane.id}-panel`}
              tabIndex={v.id === shown?.id ? 0 : -1} title={v.title} onClick={() => select(v)}>{v.title}</button>
          ))}
        </div>
        {folded.length > 0 && (
          <MenuButton iconOnly icon="more" label={`${folded.length} more ${folded.length === 1 ? "view" : "views"}`}>
            {(close) => folded.map((v) => <MenuItem key={v.id} onClick={() => { close(); select(v); }}>{v.title}</MenuItem>)}
          </MenuButton>
        )}
      </div>
      <div ref={panel} class="mo-panel" role="tabpanel" id={`mo-${pane.id}-panel`} aria-labelledby={shown && tabId(shown)} aria-busy={!built}>
        {failed && (failed.origin === "tool"
          ? off && <Banner tone="warn" role="alert">The view “{failed.title}” failed and is turned off: {off.error}. You can change it in Tools.</Banner>
          : <Banner tone="warn" role="alert">This view failed. Showing Raw instead.</Banner>)}
        {!built ? <Skeleton height={48} /> : "error" in built ? <ErrorNote error={built.error} />
          : <ViewHost key={shown?.id} spec={built.spec} onInspect={onInspect} raw={shown?.id === RAW_ID} shownRows={shownRows} />}
      </div>
    </section>
  );
}
