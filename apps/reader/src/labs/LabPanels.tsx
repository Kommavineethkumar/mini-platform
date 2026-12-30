// The panel of the Labs tool that is open, fetched with its rules the first time one opens.
import type { DatesApi } from "../dates/switch";
import type { DocState } from "../session";
import { BesidePanel } from "./BesidePanel";
import { BlanksPanel } from "./BlanksPanel";
import { ComparePanel } from "./ComparePanel";
import { FactsPanel } from "./FactsPanel";
import { TablesPanel } from "./TablesPanel";
import { TermsPanel } from "./TermsPanel";
import type { LabsApi } from "./useReaderLabs";

export function LabPanels({ api, s, narrow, dates, fill }: { api: LabsApi; s: DocState; narrow: boolean; /** The dates a person keeps (dates/); null with that switch off. */ dates?: DatesApi | null; fill?: () => void }) {
  switch (api.panel) {
    case "compare": return <ComparePanel api={api} s={s} narrow={narrow} />;
    case "facts": return <FactsPanel api={api} s={s} narrow={narrow} dates={dates} />;
    case "terms": return <TermsPanel api={api} s={s} narrow={narrow} />;
    case "beside": return <BesidePanel api={api} s={s} narrow={narrow} />;
    case "tables": return <TablesPanel api={api} s={s} narrow={narrow} />;
    case "blanks": return <BlanksPanel api={api} s={s} narrow={narrow} fill={fill} />;
    default: return null;
  }
}
