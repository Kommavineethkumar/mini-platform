// @vitest-environment happy-dom
// The field over a long list: when its words are cleared, the button that did it goes, and the keyboard is back in the field.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { Filter, focusFilter } from "../src/ui/Filter";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); });
function List() {
  const [query, setQuery] = useState("");
  return <><Filter value={query} onChange={setQuery} label="Search sites" />{query && <button type="button" id="none" onClick={() => { focusFilter(); setQuery(""); }}>Clear search</button>}</>;
}
const field = () => root.querySelector("input") as HTMLInputElement;
const type = (text: string) => act(async () => { field().focus(); field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });

it.each(['[aria-label="Clear search"]', "#none"])("keeps the keyboard when %s clears it", async (sel) => {
  await act(async () => { render(<List />, root); });
  await type("zzz");
  const button = root.querySelector<HTMLElement>(sel) as HTMLElement;
  await act(async () => { button.focus(); button.click(); });
  expect([field().value, button.isConnected, document.activeElement]).toEqual(["", false, field()]);
});
