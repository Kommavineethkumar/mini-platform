// "Blanks in this form" (Labs, `labsFormBlanks`): the fields of a PDF form that are still empty, the required ones first. Press one
// to go to it. The pages are read from the one on screen outward, and the list fills as they are. The Reader fills nothing in,
// and what the fields hold is never kept or shown.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Spinner } from "@mini/kit";
import { extractionOrder } from "../reading/extract";
import type { DocState } from "../session";
import { countLine, FIELDS_MAX, formOf, PAGE_FIELDS_MAX, PLAIN_NAME, type FieldSpot, type FormField } from "./formFields";
import { holdsXfa, readFields } from "./formReader";
import { onRowKey, PanelShell } from "./PanelShell";
import type { LabsApi } from "./useReaderLabs";

const TITLE = "Blanks in this form";
/** Rows listed before the rest wait for a press. */
const SHOWN = 300;
const NONE = { spots: [], read: 0, unread: 0, cut: false, xfa: false };

export function BlanksPanel({ api, s, narrow, fill }: { api: LabsApi; s: DocState; narrow: boolean; /** "Fill in and sign" (fill/), where that switch is on: from the list on to the answers. */ fill?: () => void }) {
  const { deps } = api, { doc } = deps.session;
  const [got, setGot] = useState<{ spots: FieldSpot[]; read: number; unread: number; cut: boolean; xfa: boolean }>(NONE);
  const [at, setAt] = useState<FormField | null>(null);
  const [folded, setFolded] = useState(false);
  const [all, setAll] = useState(false);
  const order = useMemo(() => extractionOrder(s.pages, s.page), [s.generation]);
  useEffect(() => {
    let stop = false;
    setAt(null);
    setGot(NONE);
    void (async () => {
      if (!doc) return;
      const xfa = await holdsXfa(doc), spots: FieldSpot[] = [];
      let unread = 0, cut = false;
      for (const [i, n] of order.entries()) {
        if (stop) return;
        try { const found = await readFields(doc, n); spots.push(...found); cut ||= found.length >= PAGE_FIELDS_MAX; } catch { unread++; }
        if (stop) return;
        const full = spots.length >= FIELDS_MAX && i + 1 < order.length;
        cut ||= full;
        if (full || i + 1 === order.length || (i + 1) % 10 === 0) setGot({ spots: [...spots], read: full ? order.length : i + 1, unread, cut, xfa });
        if (full) return;
        if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
      }
    })();
    return () => { stop = true; };
  }, [doc, order]);
  /** Some fields may not be among these, so nothing is said of the whole form. */
  const missed = got.unread > 0 || got.cut || got.xfa;
  const form = useMemo(() => formOf(got.spots), [got.spots]);
  const done = got.read >= s.pages, progress = `Looking for fields… ${got.read} of ${s.pages} pages`;
  const label = (n: number) => (s.model ?? s.preview)?.pages[n - 1]?.label || String(n);
  const unread = got.unread > 0 && <p>{got.unread === 1 ? "One page" : `${got.unread} pages`} could not be read.</p>;
  const foot = fill && !got.xfa && done && <Button size="sm" icon="edit" onClick={fill}>Fill in and sign</Button>;
  if (!form.total) {
    return (
      <PanelShell title={TITLE} region="form-blanks" onClose={api.close} foot={foot}>
        {!done ? <p class="labs-wait"><Spinner size={12} /><span>{progress}</span></p> : got.xfa ? <>
          <p class="labs-lead" role="status">Reader can’t read this kind of form.</p>
          <p class="labs-note">It is an XFA form, which only some PDF apps can open. Open it in Adobe Acrobat Reader to see its fields.</p>
        </> : <>
          <p class="labs-lead" role="status">{got.unread ? "No form fields were found." : "This PDF has no form fields."}</p>
          <p class="labs-note">Reader looks for fields you can type in or tick. Lines printed on the page to write on are not fields, so they are not listed.{fill && " Fill in and sign writes on those too."}</p>
          <div class="labs-notes">{unread}</div>
        </>}
      </PanelShell>
    );
  }
  const go = (f: FormField) => {
    setAt(f);
    if (narrow) setFolded(true);
    api.blanks.go({ page: f.page, box: f.box });
    deps.say(`${f.label}, page ${label(f.page)}`);
  };
  const row = (f: FormField) => (
    <li key={f.key}>
      <button type="button" class="labs-row" data-row="" aria-current={at?.key === f.key ? "true" : undefined} onClick={() => go(f)}>
        <span class="labs-meta"><span class="field-name">{f.label}</span>{f.required && <span class="fact-tag" data-tag="Required">Required</span>}<span class="labs-page">p. {label(f.page)}</span></span>
        {f.named && f.kind !== "text" && <span class="labs-sub">{PLAIN_NAME[f.kind]}</span>}
      </button>
    </li>
  );
  const toCheck = (id: string, title: string, why: string, fields: FormField[]) => fields.length > 0 && (
    <section class="field-group" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <p class="labs-note">{why}</p>
      <ol class="labs-list" aria-label={title} onKeyDown={onRowKey}>{(all ? fields : fields.slice(0, SHOWN)).map(row)}</ol>
    </section>
  );
  const small = folded && narrow, rows = all ? form.blanks : form.blanks.slice(0, SHOWN), rest = form.blanks.length - rows.length;
  const more = rest > 0 || (!all && form.unsure.length > SHOWN);
  return (
    <PanelShell title={TITLE} region="form-blanks" onClose={api.close} folded={small} onUnfold={() => setFolded(false)} foot={foot}
      status={small && at ? <><b>{at.label}</b> <span class="labs-page">p. {label(at.page)}</span></> : `${countLine(form)}${!done ? " so far" : missed ? ". Some may be missing" : ""}`}>
      {form.blanks.length > 0 ? <ol class="labs-list" aria-label="Fields still blank" onKeyDown={onRowKey}>{rows.map(row)}</ol>
        : done && <p class="labs-lead">{form.unsure.length ? "Only the fields below may be blank." : missed ? "No blank field was found." : "No field is blank."}</p>}
      {more && <Button size="sm" onClick={() => setAll(true)}>{rest > 0 ? `Show ${rest} more` : "Show all"}</Button>}
      {toCheck("fields-signed", "Signatures to check", "Something is drawn here already. Reader can’t tell if it is a signature.", form.unsure.filter((f) => f.kind === "signature"))}
      {toCheck("fields-default", "Answers to check", "Each of these is blank or holds the answer the form came with. Reader can’t tell which.", form.unsure.filter((f) => f.kind !== "signature"))}
      {!done && <p class="labs-wait"><Spinner size={12} /><span>{progress}</span></p>}
      <div class="labs-notes">
        {unread}
        {got.cut && <p>This PDF has more fields than Reader can list, so some are missing here.</p>}
        {got.xfa && <p>Part of this form is of a kind Reader can’t read, so some fields may be missing.</p>}
        <p>This goes by what is saved in the file.</p>
        <p>A box that is not ticked counts as blank only when it is required.</p>
        {deps.view() !== "page" && <p>The reading view has no fields, so going to one shows the pages.</p>}
      </div>
    </PanelShell>
  );
}
