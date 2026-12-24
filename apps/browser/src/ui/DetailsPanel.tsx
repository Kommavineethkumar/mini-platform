// Fill in your details (Labs, `labsDetails`; docs/design/fill-details.md): the chip beside the address while a field that asks for a
// detail has focus, and the list it opens. The list is what will be filled: every line names a field and shows the exact value, and
// only a ticked line goes into the page. Nothing is filled until the person presses.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Chip, Segmented, Select, Spinner } from "@mini/kit";
import { FILL_LABEL, PART_WORDS, type Row } from "../core/details";
import { hostOf } from "../core/url";
import { detailsDialog, detailsOffer, detailsPanel } from "../detailsGate";
import { dismissDetails, fillForm, holdOffer, keptDetails, letGo, lookAtForm, planOf, typedSet, useKept, type Form, type Looked } from "../details";
import { activeTab, tabs, uid } from "../state";
import { Popup } from "./common";
import "./Details.css";

export function DetailsChip({ onOpen }: { onOpen(el: Element): void }) {
  const offer = detailsOffer.value;
  if (!offer) return null;
  const says = `${FILL_LABEL} on ${offer.host}`;
  return <Chip class="details-chip" icon="user" pressed={detailsPanel.value?.tabId === offer.tabId} haspopup="dialog" label={says} title={says} onClick={(e) => onOpen(e.currentTarget as Element)}>{FILL_LABEL}</Chip>;
}

/** The set chosen last, while Mini runs. */
let lastSet = "";

export function DetailsPanel() {
  const at = detailsPanel.value, gone = !!at && activeTab.value?.id !== at.tabId;
  // Another tab came to the front: the list was about this one, and doesn't come back with it.
  useEffect(() => { if (gone) detailsPanel.value = null; }, [gone]);
  if (!at || gone) return null;
  return <Panel key={at.tabId} {...at} />;
}

const WHY: Record<Extract<Looked, { why: unknown }>["why"], string> = {
  none: "This page has no fields for your name, address, phone or email.",
  unsafe: "This page would send what you type without protection, so Mini doesn't fill it in.",
  warned: "Mini warns about this address, so it doesn't fill in your details here.",
  gone: "Mini couldn't read this page. Wait until it has loaded, then try again.",
};

function Panel({ tabId, x, y, set: wanted }: { tabId: string; x: number; y: number; set?: string }) {
  const [looked, setLooked] = useState<Looked | null>(null), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState(wanted ?? lastSet), [turned, setTurned] = useState<Record<string, boolean>>({});
  const form = useRef<Form | null>(null), acts = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => holdOffer(), []);
  useEffect(() => {
    let live = true;
    const kept = useKept();
    void kept.ready.then((ok) => { if (live && !ok) setFailed(true); });
    void lookAtForm(tabId).then((l) => { if ("form" in l) { if (!live) { letGo(l.form); return; } form.current = l.form; } if (live) setLooked(l); });
    return () => { live = false; kept.done(); if (form.current) letGo(form.current); };
  }, []);
  const sets = keptDetails.value?.sets, shown = looked && "form" in looked ? looked.form : null;
  const set = sets?.find((s) => s.id === chosen) ?? sets?.[0];
  const plan = useMemo(() => (shown && set ? planOf(shown, set) : null), [shown, set]);
  const on = (r: Row) => turned[r.id] ?? !r.has;
  const ticked = plan?.rows.filter(on) ?? [];
  const ready = !!looked && (!!sets || failed);
  // The press most people came for is under the keyboard as soon as there is one.
  useLayoutEffect(() => { if (ready) acts.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus(); }, [ready]);

  const close = () => { if (detailsPanel.peek()?.tabId === tabId) detailsPanel.value = null; };
  const back = { tabId, x, y };
  const notNow = () => { close(); dismissDetails(tabId); };
  const go = () => {
    if (!shown || !set || !ticked.length || busy) return;
    setBusy(true);
    lastSet = set.id;
    const f = shown, rows = ticked, using = set;
    form.current = null;
    close();
    void fillForm(f, using, rows);
  };
  const add = async (fromTyped: boolean) => {
    const typed = fromTyped && shown ? await typedSet(shown, uid("d"), sets?.length ? "" : "Home") : null;
    close();
    detailsDialog.value = { add: true, from: back, ...(typed ? { typed } : {}) };
  };
  const host = hostOf(tabs.peek().tabs.find((t) => t.id === tabId)?.url ?? "");

  let body: ComponentChildren = null;
  if (!ready) body = <p class="dt-note muted" role="status"><Spinner color="var(--muted)" label="" /> Looking at the form…</p>;
  else if (failed) body = <p class="dt-note" role="alert">Couldn't open your details. Try again in a moment.</p>;
  else if (looked && "why" in looked) body = <p class="dt-note" role="status">{WHY[looked.why]}</p>;
  else if (!set) {
    body = <p class="dt-note">Save your name, address, phone and email once. After that, one press fills in a form like this one.</p>;
  } else if (plan) {
    body = <>
      {sets && sets.length > 1 && <div class="dt-sets">{sets.length <= 3
        ? <Segmented kind="choice" label="Which details" value={set.id} onChange={(id) => { setChosen(id); setTurned({}); }} items={sets.map((s) => ({ value: s.id, label: s.label }))} />
        : <Select ariaLabel="Which details" value={set.id} onChange={(id) => { setChosen(id); setTurned({}); }} options={sets.map((s) => ({ value: s.id, label: s.label }))} />}</div>}
      {plan.part && <p class="dt-part">{PART_WORDS[plan.part]}</p>}
      {plan.rows.length
        ? <ul class="dt-rows" aria-label={`What goes into this form on ${host}`}>{plan.rows.map((r, i) => <li key={`${set.id}:${r.id}`}>
            {r.below && !plan.rows[i - 1]?.below && <p class="dt-below">Further down the page</p>}
            <Checkbox checked={on(r)} onChange={(v) => setTurned({ ...turned, [r.id]: v })} label={<Line row={r} on={on(r)} />} />
          </li>)}</ul>
        : <p class="dt-note" role="status">{`${set.label} has nothing more for this form.`}</p>}
      {plan.yours && <p class="dt-note muted">Card numbers, birth dates, ID numbers and passwords stay yours to type.</p>}
    </>;
  }
  const canStart = shown && !shown.private && shown.typed >= 2;
  return (
    <Popup label={FILL_LABEL} role="dialog" x={x} y={y} width={360} onClose={close}>
      <div class="dt">
        <div class="sec-title">{FILL_LABEL}</div>
        {body}
        {ready && <div class="dt-acts" ref={acts}>
          {plan ? <Button size="sm" kind="primary" disabled={!ticked.length || busy} onClick={go}>{ticked.length === 1 ? "Fill in 1 field" : `Fill in ${ticked.length} fields`}</Button>
            : !failed && !set && <Button size="sm" kind="primary" onClick={() => void add(false)}>Add your details</Button>}
          {!failed && !set && canStart && <Button size="sm" onClick={() => void add(true)}>Start from what I typed here</Button>}
          {set && <Button size="sm" kind="ghost" onClick={() => { close(); detailsDialog.value = { from: back }; }}>Change details…</Button>}
          <span class="dt-gap" />
          <Button size="sm" kind="ghost" onClick={looked && "why" in looked ? close : notNow}>{looked && "why" in looked ? "Close" : "Not now"}</Button>
        </div>}
      </div>
    </Popup>
  );
}

function Line({ row, on }: { row: Row; on: boolean }) {
  const note = !row.has ? "" : on ? "Replaces what is there" : "Something is there already";
  return <span class="dt-line"><span class="dt-k">{row.label}</span>{" "}<span class="dt-v" dir="auto">{row.value}</span>{note && <span class="dt-more">{note}</span>}</span>;
}
