// @vitest-environment happy-dom
// "/" goes to the open page's own search, else to Find a page, and the key is shown in the one field it goes to.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchBox } from "./kitx";
import { FindPage } from "./NarrowNav";
import { navFor } from "./nav";
import { useSlashKey } from "./pageSearch";

const root = document.createElement("div");
beforeEach(() => { document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const field = (name: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
const hints = () => [...root.querySelectorAll(".portal-find-key")].map((k) => k.getAttribute("title"));
const slash = (from: Element = document.body) => { const e = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }); act(() => { from.dispatchEvent(e); }); return e; };

function Page({ own, q = "", behind, dialog }: { own: boolean; q?: string; behind?: boolean; dialog?: boolean }) {
  useSlashKey();
  return <>
    <FindPage items={navFor("owner")} groupLabel={(g) => g} onOpen={vi.fn()} />
    <main hidden={behind}>
      {own && <SearchBox value={q} onInput={vi.fn()} placeholder="Search projects" page />}
      <SearchBox value="" onInput={vi.fn()} placeholder="Another filter" />
    </main>
    {dialog && <div role="dialog"><button type="button">In a dialog</button></div>}
  </>;
}
const show = (props: Parameters<typeof Page>[0]) => act(() => render(<Page {...props} />, root));

it("goes to the page's own search, which shows the key while it is empty", () => {
  show({ own: true });
  expect(hints()).toEqual(["Press / to search this page"]);
  expect(slash().defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field("Search projects"));
  // In the field, "/" is a character like any other.
  expect(slash(field("Search projects") ?? undefined).defaultPrevented).toBe(false);
  show({ own: true, q: "pay" });
  expect(hints()).toEqual([]);
});

it("goes to Find a page where the page has no search, and follows the search as it comes and goes", () => {
  show({ own: false });
  expect(hints()).toEqual(["Press / to find a page"]);
  slash();
  expect(document.activeElement).toBe(field("Find a page"));
  field("Find a page")?.blur();
  show({ own: true });
  expect(hints()).toEqual(["Press / to search this page"]);
  show({ own: false });
  expect(hints()).toEqual(["Press / to find a page"]);
});

it("skips a page behind the section list, and stays out of a dialog", () => {
  show({ own: true, behind: true });
  slash();
  expect(document.activeElement).toBe(field("Find a page"));
  field("Find a page")?.blur();
  show({ own: true, dialog: true });
  const inside = root.querySelector('[role="dialog"] button');
  if (!inside) throw new Error("no dialog");
  expect(slash(inside).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(document.body);
});
