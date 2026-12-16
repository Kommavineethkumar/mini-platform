// @vitest-environment happy-dom
// An app that declares a search provider gets one switch on its Library page (security review M4): off means the app
// is no longer sent what the person types in Mini's search.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { SEARCH_OFF_KEY, loadSearchProviders, searchProvidersOff } from "../../state/searchProviders";
import { searchSources } from "../../state/crossSearch";
import { SEARCH_ROW_OFF, SEARCH_ROW_ON, SearchProviderRow } from "../library/SearchProviderRow";

const ACME = "com.acme.wiki";
const APPS = [{ id: ACME, enabled: true, manifest: { name: "Acme Wiki", search: { action: "wiki.find.v1" } } }];
const ACTIONS = [{ id: "wiki.find.v1", appId: ACME, appName: "Acme Wiki", title: "Find", sideEffect: "none", handler: "worker", input: {} }] as never[];
const theSwitch = (): HTMLButtonElement => {
  const sw = host.querySelector<HTMLButtonElement>('[role="switch"]');
  if (!sw) throw new Error("no switch");
  return sw;
};
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

let stored: Record<string, unknown>;
let host: HTMLElement;

beforeEach(async () => {
  stored = {};
  vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ ...stored }));
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { Object.assign(stored, s); return undefined as never; });
  searchProvidersOff.value = null;
  await loadSearchProviders(true);
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, host); host.remove(); vi.restoreAllMocks(); });

describe("the search switch on an app's page", () => {
  it("says the app sees what is typed, and turning it off stops the palette asking that app", async () => {
    await act(async () => { render(h(SearchProviderRow, { appId: ACME, appName: "Acme Wiki" }), host); });
    await flush();
    const sw = theSwitch();
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain(SEARCH_ROW_ON);
    expect(searchSources(APPS, ACTIONS, searchProvidersOff.value)).toHaveLength(1);

    await act(async () => { sw.click(); });
    await flush();
    expect(stored[SEARCH_OFF_KEY]).toEqual([ACME]);
    expect(host.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain(SEARCH_ROW_OFF);
    expect(searchSources(APPS, ACTIONS, searchProvidersOff.value)).toHaveLength(0);

    await act(async () => { theSwitch().click(); });
    await flush();
    expect(stored[SEARCH_OFF_KEY]).toEqual([]);
    expect(searchSources(APPS, ACTIONS, searchProvidersOff.value)).toHaveLength(1);
  });

  it("cannot be pressed before the stored choice is known", async () => {
    searchProvidersOff.value = null;
    vi.spyOn(api, "coreSettings").mockImplementation(() => new Promise(() => {}));
    await act(async () => { render(h(SearchProviderRow, { appId: ACME, appName: "Acme Wiki" }), host); });
    const sw = theSwitch();
    expect(sw.disabled).toBe(true);
    expect(sw.getAttribute("aria-checked")).toBe("false");
  });
});
