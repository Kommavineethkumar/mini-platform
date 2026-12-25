// @vitest-environment happy-dom
// A session opened with no cards yet has the caret in its first lane's field; one with cards, one that can't be written in and one
// where the person has gone on to something else are left alone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, expect, it } from "vitest";
import { useFirstField } from "../src/firstField";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); (document.activeElement as HTMLElement | null)?.blur?.(); });

function Board(p: { on?: boolean; writable?: boolean; cards: number | null }) {
  const lanes = useRef<HTMLDivElement>(null);
  useFirstField({ on: p.on ?? true, writable: p.writable ?? true, cards: p.cards, lanes });
  return <><button type="button">Back</button><div class="heading"><h1 tabIndex={-1}>Ideas</h1></div><div ref={lanes}>{["a", "b"].map((l) => <section class="lane" key={l}><div class="lane-add"><textarea id={l} /></div></section>)}</div></>;
}
const show = (p: Parameters<typeof Board>[0]) => act(() => render(<Board {...p} />, root));
const at = () => document.activeElement?.id;

it("waits for the board to be read, then puts the caret in the first lane, once", () => {
  show({ cards: null });
  expect(at()).toBeFalsy();
  show({ cards: 0 });
  expect(at()).toBe("a");
  (document.activeElement as HTMLElement).blur();
  show({ cards: null }); show({ cards: 0 });
  expect(at()).toBeFalsy();
});
it.each([{ cards: 3 }, { cards: 0, writable: false }, { cards: 0, on: false }])("leaves it alone for %o", (p) => {
  show({ ...p, cards: null }); show(p);
  expect(at()).toBeFalsy();
});
it("goes on from the session's title, where the keyboard waits while the board is read", () => {
  show({ cards: null });
  root.querySelector("h1")?.focus();
  show({ cards: 0 });
  expect(at()).toBe("a");
});
it("does not take focus from where the person put it", () => {
  show({ cards: null });
  const back = root.querySelector("button");
  back?.focus();
  show({ cards: 0 });
  expect(document.activeElement).toBe(back);
});
