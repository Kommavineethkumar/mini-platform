// @vitest-environment happy-dom
// More notes than fit at once, from the keyboard: "Show more" goes with what it did, and must not leave the keyboard on the page.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { NotesForMe } from "../src/FocusNotesView";

it("Show more goes on to the first note it showed, not to Done", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const got = Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, who: "Asha", text: `Note ${i}`, at: 1_700_000_000_000 + i }));
  const remove = vi.fn(async () => true), notes = { got, left: [], mayWrite: true, offline: false, full: null, remove };
  await act(() => render(<NotesForMe notes={notes as never} show place="Team" whenOf={() => "9:00"} onNext={() => {}} onKeep={async () => undefined} onLost={() => {}} />, root));
  const more = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show 2 more");
  if (!more) throw new Error("no Show more");
  await act(async () => { more.focus(); more.click(); });
  expect(more.isConnected).toBe(false);
  expect(document.activeElement?.textContent).toContain("Note 5");
  expect(remove).not.toHaveBeenCalled();
  await act(() => render(null, root)); root.remove();
});
