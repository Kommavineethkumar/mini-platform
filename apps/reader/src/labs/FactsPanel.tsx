// "Dates, amounts and duties" (Labs, `labsKeyFacts`): what a busy reader looks for in the open PDF, in groups, each row one
// press from its sentence on the page. Found on the device when the panel opens, and kept only in memory. Rules: facts.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, Spinner, Tabs } from "@mini/kit";
import type { DatesApi } from "../dates/switch";
import { shareText } from "../notesHandoff";
import type { ReadingModel } from "../reading/model";
import type { DocState } from "../session";
import { FACT_KINDS, FACT_LIMIT, FACT_NAMES, factsNote, factsTable, findFacts, todayNumber, type Fact, type FactKind, type Facts, type Place } from "./facts";
import { copyText, onRowKey, PanelShell, textStatus } from "./PanelShell";
import type { LabDeps, LabsApi } from "./useReaderLabs";

/** What was found, kept with the text it was found in and the day it was read on. */
const found = new WeakMap<ReadingModel, { today: number; facts: Facts }>();
/** Pages a row offers before the rest are folded into a count. */
const PAGES_SHOWN = 6;

function useFacts(model: ReadingModel | null): Facts | "failed" | null {
  const [, redraw] = useState(0);
  const [failed, setFailed] = useState(false);
  const today = todayNumber(new Date()), kept = model ? found.get(model) : undefined, ready = kept?.today === today;
  useEffect(() => {
    if (!model || ready) return;
    let stop = false;
    setFailed(false);
    findFacts(model, today, { cancelled: () => stop }).then((facts) => { found.set(model, { today, facts }); if (!stop) redraw((n) => n + 1); }, () => { if (!stop) setFailed(true); });
    return () => { stop = true; };
  }, [model, ready, today]);
  return ready && kept ? kept.facts : failed ? "failed" : null;
}

export function FactsPanel({ api, s, narrow, dates }: { api: LabsApi; s: DocState; narrow: boolean; dates?: DatesApi | null }) {
  const { deps } = api;
  const facts = useFacts(s.model);
  const [picked, setPicked] = useState<FactKind>("dates");
  const [at, setAt] = useState<{ id: string; page: number } | null>(null);
  const [folded, setFolded] = useState(false);
  const [saving, setSaving] = useState(false);
  const small = folded && narrow;
  const wait = textStatus(s);
  const title = s.title || s.name;
  const go = (f: Fact, p: Place) => {
    setAt({ id: f.id, page: p.page });
    api.go({ page: p.page, blockId: p.blockId, text: p.text, marks: p.mark[1] > p.mark[0] ? [p.mark] : [] });
    if (narrow) setFolded(true);
  };

  if (wait || !facts || facts === "failed") {
    const text = wait?.text ?? (facts === "failed" ? "The list could not be made. Close this panel and open it again." : "Looking through the text…");
    return (
      <PanelShell title={PANEL} region="key-facts" onClose={api.close}>
        {wait && !wait.reading || facts === "failed" ? <p class="labs-note" role="status">{text}</p> : <p class="labs-wait"><Spinner size={12} /><span role="status">{text}</span></p>}
      </PanelShell>
    );
  }
  const kinds = FACT_KINDS.filter((k) => facts.groups[k].length), gone = dates?.gone(facts.groups.dates);
  if (!kinds.length) {
    return (
      <PanelShell title={PANEL} region="key-facts" onClose={api.close}>
        <p class="labs-lead">Nothing found in this PDF.</p>
        {gone && <ol class="labs-list" aria-label={FACT_NAMES.dates}>{gone}</ol>}
        <p class="labs-note">Dates, amounts, percentages, email addresses and phone numbers are found when they are written out in full. Duties are found in English only.</p>
      </PanelShell>
    );
  }
  const kind = kinds.includes(picked) ? picked : (kinds[0] as FactKind), rows = facts.groups[kind], more = facts.more[kind] ?? 0;
  const current = at && rows.find((f) => f.id === at.id);
  const label = (k: FactKind) => `${FACT_NAMES[k]} ${facts.groups[k].length + (facts.more[k] ?? 0)}`;
  const name = FACT_NAMES[kind].toLowerCase();
  return (
    <PanelShell title={PANEL} region="key-facts" onClose={api.close} folded={small} onUnfold={() => setFolded(false)}
      status={small && current ? <><b>{current.value}</b> <span class="fact-page">{pageWord(at.page, current)}</span><br />{current.sentence}</> : undefined}
      top={kinds.length > 1 ? <Tabs label="What to list" value={kind} items={kinds.map((k) => ({ value: k, label: label(k) }))} onChange={setPicked} /> : <b class="fact-only">{label(kind)}</b>}
      foot={small ? undefined : <>
        <Button size="sm" icon="copy" title="Copy these rows to paste into a spreadsheet" onClick={() => void copyText(factsTable(kind, rows), `Copied ${rows.length} ${rows.length === 1 ? "row" : "rows"}. Paste into a spreadsheet.`, deps)}>Copy as table</Button>
        <Button size="sm" icon="note" disabled={saving} onClick={() => { setSaving(true); void saveNote(deps, s, `${title}: ${name}`, factsNote(kind, rows)).finally(() => setSaving(false)); }}>Save to Notes</Button>
      </>}>
      {kind === "dates" && dates?.hint(rows)}
      <ol class="labs-list" aria-label={FACT_NAMES[kind]} onKeyDown={onRowKey}>
        {rows.map((f) => <FactRow key={f.id} f={f} at={at?.id === f.id ? at.page : null} onGo={(p) => go(f, p)} kept={dates?.row(f, (p) => go(f, p))} />)}
        {kind === "dates" && gone}
      </ol>
      <div class="labs-notes">
        {more > 0 && <p>The first {FACT_LIMIT} are listed. {more} more are not.</p>}
        {!facts.groups.duties.length && <p>No duties found. They are found in English only.</p>}
        <p>Found by rules, so some may be missed. Check the PDF before you rely on this list.</p>
      </div>
    </PanelShell>
  );
}
const PANEL = "Dates, amounts and duties";
const pageWord = (page: number, f: Fact) => `p. ${f.places.find((p) => p.page === page)?.label ?? page}`;

/** The sentence with its value in bold, where it can be pointed at. */
function Sentence({ f }: { f: Fact }) {
  const first = f.places[0], written = first && first.mark[1] > first.mark[0] ? first.text.slice(...first.mark) : "", i = written ? f.sentence.indexOf(written) : -1;
  return <span class="fact-sentence">{i < 0 ? f.sentence : [f.sentence.slice(0, i), <b key="v">{written}</b>, f.sentence.slice(i + written.length)]}</span>;
}

function FactRow({ f, at, onGo, kept }: { f: Fact; at: number | null; onGo(p: Place): void; kept?: ReturnType<DatesApi["row"]> }) {
  const [all, setAll] = useState(false);
  const [first, ...rest] = f.places as [Place, ...Place[]];
  const shown = all ? rest : rest.slice(0, PAGES_SHOWN), pages = useRef<HTMLDivElement>(null);
  // The button that showed the rest is gone: focus goes on to the first page it brought.
  useLayoutEffect(() => { if (all) pages.current?.querySelectorAll<HTMLElement>("button")[PAGES_SHOWN]?.focus({ preventScroll: true }); }, [all]);
  return (
    <li class="fact" data-current={at !== null ? "" : undefined} data-leaf={kept?.before ? "" : undefined}>
      {kept?.before}
      <button type="button" class="labs-row" data-row="" aria-current={at === first.page ? "true" : undefined} onClick={() => onGo(first)}>
        <span class="labs-meta">
          <span class="fact-value">{f.value}</span>
          {f.tag && <span class="fact-tag" data-tag={f.tag}>{f.tag}</span>}
          <span class="labs-page">p. {first.label}</span>
        </span>
        {f.when && <span class="fact-when" data-past={f.when === "Past" ? "" : undefined}>{f.when}</span>}
        <Sentence f={f} />
      </button>
      {rest.length > 0 && <div class="fact-also" ref={pages}>
        <span>Also on</span>
        {shown.map((p) => <button type="button" key={p.page} class="fact-page" aria-label={`Go to page ${p.label} for ${f.value}`} aria-current={at === p.page ? "true" : undefined} onClick={() => onGo(p)}>p. {p.label}</button>)}
        {rest.length > shown.length && <button type="button" class="fact-page" aria-expanded={false} onClick={() => setAll(true)}><Icon name="more" size={12} />{rest.length - shown.length} more</button>}
      </div>}
      {kept?.after}
    </li>
  );
}

/** Hand the list to Notes' capture sheet, where the person chooses what is kept; nothing is saved by the hand-off. */
async function saveNote(d: LabDeps, s: DocState, title: string, text: string): Promise<void> {
  const unsure = "Could not confirm the handoff. Check Notes before trying again.";
  try {
    // The note is named for the list; its source stays the PDF.
    const share = shareText({ title: s.title || s.name, path: s.path, page: s.page }, text, "", text);
    const r = await mini.intents.send({ ...share, data: { ...share.data, title: title.slice(0, 300) } });
    if (r.ok || r.status === "cancelled") return;
    d.problem(r.status === "pending" ? "Saving to Notes is waiting for approval in Requests." : r.status === "none" ? "No Notes app is installed to save this to." : r.status === "denied" ? "The handoff was declined." : unsure);
  } catch { d.problem(unsure); }
}
