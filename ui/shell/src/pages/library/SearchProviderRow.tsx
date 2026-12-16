// One row on an app's Library page, shown only for an app that declares a search provider (CONTRACT § 3.17): what the
// person types in Mini's search is sent to that app, and this switch stops it. The choice is kept by
// `state/searchProviders.ts` and honoured by the palette (`searchSources`).
import { useEffect } from "preact/hooks";
import { ErrorNote, SettingRow, Toggle } from "@mini/kit";
import { useAction } from "../common/hooks";
import { loadSearchProviders, searchProvidersOff, setSearchProvider } from "../../state/searchProviders";

export const SEARCH_ROW_TITLE = "Answers Mini's search";
export const SEARCH_ROW_ON = "Sees what you type in Mini's search, so it can show its own results.";
export const SEARCH_ROW_OFF = "Turned off. It does not see what you type in Mini's search.";

export function SearchProviderRow(props: { appId: string; appName: string }) {
  useEffect(() => { void loadSearchProviders(); }, []);
  const save = useAction();
  const off = searchProvidersOff.value;
  const on = off !== null && !off.has(props.appId);
  return (
    <div data-testid="search-provider-row">
      <SettingRow title={SEARCH_ROW_TITLE} sub={off === null ? "Checking…" : on ? SEARCH_ROW_ON : SEARCH_ROW_OFF}
        control={<Toggle label={`Let ${props.appName} answer Mini's search`} on={on} disabled={off === null || save.busy} onChange={(next) => { void save.run(() => setSearchProvider(props.appId, next)); }} />} />
      <ErrorNote error={save.error} />
    </div>
  );
}
