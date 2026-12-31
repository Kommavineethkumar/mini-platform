// "References" beside the page: one row for each entry of the PDF's own reference list. A press goes to where the PDF cites it
// first and opens the row, with the entry as printed and what can be done next; ticking some saves them to Notes as a reading
// list. An entry that could not be told apart shows its own words (parse.ts).
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, MenuItem, Select } from "@mini/kit";
import { CITE_STYLES, CITE_STYLE_NAMES, type CiteStyle } from "@mini/sdk/cite";
import { focusLost, useGoOn } from "../keepFocus";
import { onRowKey, PanelShell } from "../labs/PanelShell";
import { SearchField } from "../SearchField";
import { MoreMenu } from "../study/MoreMenu";
import { searchRefs } from "./next";
import { whoOf } from "./parse";
import { RefNext } from "./RefNext";
import type { Ref } from "./read";
import type { RefsApi } from "./useRefs";

const OPTIONS = CITE_STYLES.map((value) => ({ value, label: CITE_STYLE_NAMES[value] }));
/** Rows drawn at first, and with each "Show more". */
const ROWS = 200;
/** Fewer than this are found by eye. */
const SEARCH_FROM = 6;
const start = (s: string): string => (s.length > 70 ? `${s.slice(0, 69).trimEnd()}…` : s);
const count = (n: number): string => `${n} ${n === 1 ? "reference" : "references"}`;

export function RefsPanel({ api, style, onStyle, label, narrow }: { api: RefsApi; style: CiteStyle; onStyle(s: CiteStyle): void; /** The number printed on a page. */ label(page: number): string; narrow: boolean }) {
  const all = api.list?.refs ?? [], found = searchRefs(all, api.query), asked = api.query.trim();
  const [rows, setRows] = useState(ROWS), [folded, setFolded] = useState(false);
  const list = useRef<HTMLOListElement>(null), goOn = useGoOn(list, "[data-row]");
  const here = all.find((r) => r.id === api.at?.id), small = folded && narrow && !!here;
  const go = (r: Ref, where: "cited" | "list") => { api.go(r, where); if (narrow) setFolded(true); };
  const next = (r: Ref) => (
    <RefNext api={api} r={r}>
      {r.cited && (api.at?.where === "cited" ? <Button size="sm" kind="ghost" icon="list" onClick={() => go(r, "list")}>Show it in the list</Button>
        : <Button size="sm" kind="ghost" icon="left" onClick={() => go(r, "cited")}>Show where it is cited</Button>)}
    </RefNext>
  );
  return (
    <PanelShell title="References" region="references" onClose={api.close} folded={small} onUnfold={() => setFolded(false)}
      status={small && here ? <><b>{nameOf(here)}</b> <span class="labs-sub">{whereOf(here, api, label)}</span></> : asked ? (found.length ? `${found.length} of ${count(all.length)}` : `No reference has “${asked}”.`) : count(all.length)}
      top={all.length >= SEARCH_FROM ? <SearchField label="Search the references" placeholder="Search references" value={api.query} onInput={api.setQuery} /> : undefined}
      foot={small && here ? next(here) : <Foot api={api} found={found} style={style} onStyle={onStyle} />}>
      <ol ref={list} class="labs-list" aria-label="References" onKeyDown={onRowKey}>
        {found.slice(0, rows).map((r) => (
          <Row key={r.id} r={r} current={here === r} picked={api.picked.has(r.id)} owned={!!api.copyOf(r)} onPick={(on) => api.pick([r.id], on)} onGo={() => go(r, "cited")}>
            {here === r && <div class="ref-open">
              {r.parts.title && <p class="ref-full">{r.text}</p>}
              <p class="labs-sub">{whereOf(r, api, label)}</p>
              {next(r)}
            </div>}
          </Row>
        ))}
      </ol>
      {found.length > rows && <Button size="sm" onClick={() => { goOn(); setRows(rows + ROWS); }}>Show {Math.min(ROWS, found.length - rows)} more</Button>}
    </PanelShell>
  );
}

/** What an entry is called in one line. */
const nameOf = (r: Ref): string => [r.label && `[${r.label}]`, whoOf(r.parts) || start(r.parts.title ?? r.text), r.parts.year].filter(Boolean).join(" ");
function whereOf(r: Ref, api: RefsApi, label: (page: number) => string): string {
  if (!r.cited) return `On page ${label(r.page)}. Reader did not find where this PDF cites it.`;
  return api.at?.where === "list" ? `Page ${label(r.page)}, in the list` : `First cited on page ${label(r.cited.page)}`;
}

function Row({ r, current, picked, owned, onPick, onGo, children }: { r: Ref; current: boolean; picked: boolean; owned: boolean; onPick(on: boolean): void; onGo(): void; children?: ComponentChildren }) {
  const who = whoOf(r.parts), { title, year } = r.parts;
  return (
    <li class="ref" data-current={current ? "" : undefined}>
      <Checkbox checked={picked} onChange={onPick} label={<span class="sr">Select {start(title ?? r.text)}</span>} />
      <div class="ref-body">
        <button type="button" class="labs-row" data-row="" aria-current={current ? "true" : undefined} aria-expanded={current} onClick={onGo}>
          {(r.label || (title && (who || year)) || owned) && <span class="labs-meta">
            {r.label && <span class="ref-no">{r.label}</span>}
            {title && who && <span class="ref-who">{who}</span>}
            {title && year && <span class="ref-year">{year}</span>}
            {owned && <span class="fact-tag">In your PDFs</span>}
          </span>}
          <span class={title ? "ref-title" : "ref-text"} data-whole={current ? "" : undefined}>{title ?? r.text}</span>
        </button>
        {children}
      </div>
    </li>
  );
}

/** Select, then one clear thing to do with what is selected. */
function Foot({ api, found, style, onStyle }: { api: RefsApi; found: readonly Ref[]; style: CiteStyle; onStyle(s: CiteStyle): void }) {
  const n = api.picked.size, ids = found.map((r) => r.id), rest = ids.some((id) => !api.picked.has(id));
  // The foot changes with the first and the last one ticked, and takes the button that was pressed with it.
  const foot = useRef<HTMLDivElement>(null), had = useRef(n > 0), cleared = useRef(false);
  useLayoutEffect(() => { if (had.current !== n > 0 && (cleared.current || focusLost())) foot.current?.querySelector("button")?.focus({ preventScroll: true }); had.current = n > 0; cleared.current = false; }, [n > 0]);
  if (!found.length && !n) return null;
  const every = `Select all ${found.length}${api.query.trim() ? " found" : ""}`;
  return (
    <div ref={foot} class="ref-foot">
      {n === 0 ? <Button size="sm" onClick={() => api.pick(ids, true)}>{every}</Button> : <>
        <Button size="sm" kind="primary" icon="note" title="A note with a to-do box for each" onClick={api.save}>Save to Notes</Button>
        <Select ariaLabel="Citation style" value={style} options={OPTIONS} onChange={onStyle} width={104} />
        <MoreMenu label="More for the selected references" up>{(close) => <>
          {rest && <MenuItem icon="check" onClick={() => { close(); api.pick(ids, true); }}>{every}</MenuItem>}
          <MenuItem icon="x" onClick={() => { cleared.current = true; close(); api.pick([...api.picked], false); }}>Clear the selection</MenuItem>
        </>}</MoreMenu>
        <span class="study-room" role="status">{n} selected</span>
      </>}
    </div>
  );
}
