// @vitest-environment happy-dom
// Study's foot offers "Send to…" for the kept excerpts, only when there are some; the button takes the focus back when nothing went.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { addExcerpt, studyMap } from "../src/study/model";
import { StudyPanel } from "../src/study/StudyPanel";
import type { StudyApi } from "../src/study/useStudy";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); });
const api = (count: number) => {
  let study: StudyApi["study"] = { excerpts: [] };
  for (let i = 0; i < count; i++) study = addExcerpt(study, { page: 1, quote: `q${i}`, rects: [], rot: 0, chapter: "" }, `xaaaaaaaaa${i}`, i);
  return { on: true, keeps: true, study, map: studyMap(study, []), open: true, focus: null, fresh: null, setFocus() {}, setOpen() {}, excerpt() {}, change() {}, go() {}, mapInCanvas() {}, arrive() {}, scroller: null } as StudyApi;
};
const button = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Send to…");

it("sends the excerpts from Study's foot, only when there are some", () => {
  const onSend = vi.fn((stay: () => void) => stay());
  act(() => render(<StudyPanel api={api(0)} title="Vents" onClose={() => {}} onGoChapter={() => {}} onSend={onSend} />, root));
  expect(button()).toBeUndefined();
  act(() => render(<StudyPanel api={api(2)} title="Vents" onClose={() => {}} onGoChapter={() => {}} onSend={onSend} />, root));
  act(() => button()?.click());
  expect(onSend).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(button());
});
