// The panel of the Labs tool that is open, fetched with its rules the first time one opens.
import type { DocState } from "../session";
import { ComparePanel } from "./ComparePanel";
import { FactsPanel } from "./FactsPanel";
import { TermsPanel } from "./TermsPanel";
import type { LabsApi } from "./useReaderLabs";

export function LabPanels({ api, s, narrow }: { api: LabsApi; s: DocState; narrow: boolean }) {
  switch (api.panel) {
    case "compare": return <ComparePanel api={api} s={s} narrow={narrow} />;
    case "facts": return <FactsPanel api={api} s={s} narrow={narrow} />;
    case "terms": return <TermsPanel api={api} s={s} narrow={narrow} />;
    default: return null;
  }
}
