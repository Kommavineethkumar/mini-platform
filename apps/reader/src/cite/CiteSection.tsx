// "Citation" in the Properties sheet: the open PDF written as a reference in the style the person uses, what the file does not
// say, and the details to correct. The words are the person's from the first change on; "Use what the PDF says" goes back.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Select, TextArea } from "@mini/kit";
import { CITE_STYLES, CITE_STYLE_NAMES, doiOf, missingDetails, parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";
import type { CiteApi } from "./useCite";
import "./cite.css";

const OPTIONS = CITE_STYLES.map((value) => ({ value, label: CITE_STYLE_NAMES[value] }));

export function CiteSection({ api, onCopy }: { api: CiteApi; onCopy: () => void }) {
  const [editing, setEditing] = useState(false);
  const missing = missingDetails(api.details), root = useRef<HTMLElement>(null), was = useRef(false);
  // The keyboard goes into the form with the person, and back to the button that opened it.
  useEffect(() => {
    if (editing !== was.current) root.current?.querySelector<HTMLElement>(editing ? "input" : ".cite-edit")?.focus();
    was.current = editing;
  }, [editing]);
  return (
    <section ref={root} class="cite" aria-label="Citation">
      <h3>Citation</h3>
      {editing ? <CiteForm api={api} onDone={() => setEditing(false)} /> : <>
        <p class={api.style === "bibtex" ? "cite-text code" : "cite-text"}>{api.text()}</p>
        {missing.length > 0 && <p class="cite-hint">{api.own || api.given ? `There is no ${missing.join(" or ")} yet.` : `The PDF does not say its ${missing.join(" or ")}. You can add ${missing.length > 1 ? "them" : "it"}.`}</p>}
        {api.given && <p class="cite-hint">These details come from the references file you brought in.</p>}
        <div class="cite-acts">
          <Button icon="copy" size="sm" onClick={onCopy}>Copy citation</Button>
          <Button size="sm" kind="ghost" class="cite-edit" onClick={() => setEditing(true)}>Edit details</Button>
          <span class="cite-style"><Select ariaLabel="Citation style" value={api.style} options={OPTIONS} onChange={api.setStyle} width={120} /></span>
        </div>
      </>}
    </section>
  );
}

function CiteForm({ api, onDone }: { api: CiteApi; onDone: () => void }) {
  const d = api.details;
  const [f, setF] = useState({ title: d.title ?? "", authors: (d.authors ?? []).join("\n"), year: d.year ?? "", publisher: d.publisher ?? "", doi: d.doi ?? "", url: d.url ?? "" });
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((was) => ({ ...was, [k]: v }));
  const next: CiteDetails = parseCiteDetails({ ...f, authors: f.authors.split("\n"), ...(d.arxiv ? { arxiv: d.arxiv } : {}) });
  const wrong = {
    year: f.year.trim() && !next.year ? "Write the year in digits, like 2019." : "",
    doi: f.doi.trim() && !doiOf(f.doi) ? "A DOI starts with 10, like 10.1000/182." : "",
    url: f.url.trim() && !next.url ? "Write the whole address, starting with https://." : "",
  };
  const keep = async (value: CiteDetails | null) => {
    if (busy) return;
    setBusy(true);
    const ok = await api.save(value);
    setBusy(false);
    if (ok) onDone(); else setProblem("Couldn’t save the details. Try again.");
  };
  const submit = () => { setTried(true); if (!wrong.year && !wrong.doi && !wrong.url) void keep(next); };
  return (
    <form class="cite-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field label="Title" value={f.title} onInput={set("title")} />
      <TextArea label="Authors" rows={3} value={f.authors} onInput={set("authors")} hint="One name on each line, like Vaswani, Ashish" />
      <Field label="Year" value={f.year} onInput={set("year")} error={tried ? wrong.year || undefined : undefined} hint={api.madeIn ? `This file was made in ${api.madeIn}. The work may be older.` : undefined} width={api.madeIn ? undefined : 120} />
      <Field label="Journal, publisher or site" value={f.publisher} onInput={set("publisher")} />
      <Field label="DOI" value={f.doi} onInput={set("doi")} error={tried ? wrong.doi || undefined : undefined} />
      <Field label="Web address" value={f.url} onInput={set("url")} error={tried ? wrong.url || undefined : undefined} />
      {!api.keeps && <p class="cite-hint">This PDF is not in your workspace folder, so your changes last until you close it.</p>}
      {problem && <p class="cite-hint" role="alert">{problem}</p>}
      <div class="cite-acts">
        <Button kind="primary" size="sm" type="submit" disabled={busy}>Save details</Button>
        <Button size="sm" kind="ghost" onClick={onDone}>Cancel</Button>
        {(api.own || api.given) && <Button size="sm" kind="ghost" disabled={busy} onClick={() => void keep(null)}>Use what the PDF says</Button>}
      </div>
    </form>
  );
}
