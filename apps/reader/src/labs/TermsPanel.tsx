// "Terms in this PDF" (Labs, `labsTerms`): every term and short form the document defines, with its own words for each, to
// search and to go to. It is also the keyboard's way to a definition from the page view.
import { useState } from "preact/hooks";
import { Spinner } from "@mini/kit";
import { SearchField } from "../SearchField";
import type { DocState } from "../session";
import { onRowKey, PanelShell, textStatus } from "./PanelShell";
import { Defined, definitionTarget } from "./TermLayer";
import { searchTerms, type Definition, type Term } from "./terms";
import type { LabsApi } from "./useReaderLabs";

export function TermsPanel({ api, s, narrow }: { api: LabsApi; s: DocState; narrow: boolean }) {
  const { terms, learn } = api;
  const [query, setQuery] = useState("");
  const [at, setAt] = useState<{ term: Term; d: Definition } | null>(null);
  const [folded, setFolded] = useState(false);
  const small = folded && narrow;
  const wait = textStatus(s);
  const title = "Terms in this PDF";
  if (wait || !terms || typeof terms === "string") {
    const text = wait?.text ?? (terms === "failed" ? "The terms could not be found. Turn this off and on in the app's settings to try again." : "Looking for terms…");
    return (
      <PanelShell title={title} region="terms" onClose={api.close}>
        {(wait && !wait.reading) || terms === "failed" ? <p class="labs-note" role="status">{text}</p> : <p class="labs-wait"><Spinner size={12} /><span role="status">{text}</span></p>}
      </PanelShell>
    );
  }
  const all = terms.index.terms;
  if (!all.length) {
    return (
      <PanelShell title={title} region="terms" onClose={api.close}>
        <p class="labs-lead">This PDF does not define any terms.</p>
        <p class="labs-note">Reader looks for words a document defines, such as “Fees” means the sums below, names given in brackets, and short forms after their long form.</p>
      </PanelShell>
    );
  }
  const found = searchTerms(all, query);
  const go = (term: Term, d: Definition) => { setAt({ term, d }); api.visit(definitionTarget(term, d), "terms"); if (narrow) setFolded(true); };
  return (
    <PanelShell title={title} region="terms" onClose={api.close} folded={small} onUnfold={() => setFolded(false)}
      status={small && at ? <><b>{at.term.term}</b> <span class="labs-page">p. {at.d.label}</span><br />{at.d.text}</>
        : query.trim() ? (found.length ? `${found.length} of ${all.length} terms` : `No terms match “${query.trim()}”.`) : `${all.length} ${all.length === 1 ? "term" : "terms"}`}
      top={all.length > 5 ? <SearchField label="Search terms" value={query} onInput={setQuery} /> : undefined} foot={small ? undefined : learn?.foot}>
      {learn?.picking?.(found) ?? <ol class="labs-list" aria-label="Terms" onKeyDown={onRowKey}>
        {found.map((t) => (
          <li key={t.key}>
            {t.definitions.map((d, i) => (
              <button type="button" key={i} class="labs-row" data-row="" aria-current={at?.d === d ? "true" : undefined} onClick={() => go(t, d)}>
                <span class="labs-meta"><span class="term-row-name">{t.term}</span>{t.definitions.length > 1 && <span class="labs-sub">{i + 1} of {t.definitions.length}</span>}<span class="labs-page">p. {d.label}</span></span>
                {i === 0 && learn?.row(t)}
                {d.long && <span>{d.long}</span>}
                <span class="fact-sentence term-row-text"><Defined text={d.text} term={t.term} /></span>
              </button>
            ))}
          </li>
        ))}
      </ol>}
      {learn?.tally}
    </PanelShell>
  );
}
