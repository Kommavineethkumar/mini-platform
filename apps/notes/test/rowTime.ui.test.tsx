// @vitest-environment happy-dom
// The time in a row of the notes list: a row is drawn again when its words for the time change, and not before. Rows drawn at
// different moments used to say "2 min ago" above "Just now".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { NoteRow } from "../src/NoteRow";
import type { NoteView } from "../src/core";

const START = new Date("2026-12-10T09:00:00Z").getTime();
const note = { id: "n_1", text: "Pune\n\nFort walk.", title: "Pune", pinned: false, createdAt: START, updatedAt: START } as NoteView;
const pick = () => {};
let host: HTMLElement;
const draw = (inTrash = false) => render(<NoteRow note={note} query="" selected={false} inTrash={inTrash} peer={undefined} onPick={pick} />, host);
const when = () => host.querySelector(".when")?.textContent;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(START); host = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, host); host.remove(); vi.useRealTimers(); });

it("follows the clock although nothing else about the row changed", () => {
  draw();
  expect(when()).toBe("Just now");
  vi.setSystemTime(START + 2 * 60_000);
  draw();
  expect(when()).toBe("2 min ago");
});

it("is not drawn again while the words stay the same", () => {
  draw();
  const drawn = vi.spyOn(NoteRow.prototype, "render");
  vi.setSystemTime(START + 10_000);
  draw();
  expect(drawn).not.toHaveBeenCalled();
  drawn.mockRestore();
});
