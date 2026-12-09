// @vitest-environment happy-dom
// Settings, Privacy and data: "Forget layout history" (Half-remembered, labs.recall) shows only with the lab on, and
// forgetting asks first, then deletes the record on this device.
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { RecallSection } from "./PrivacyRecall";
import { labRecall } from "../../state/labs";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall } from "../../state/layoutRecall";
import { __resetRecallForTests } from "../../state/layoutRecallStore";

let root: HTMLElement;
const now = Date.now();
const seed = () => {
  const e = captureRecall({ mode: 2, items: [{ id: "a", appId: "browser", viewId: "main", slot: "pane" }, { id: "b", appId: "notes", viewId: "main", slot: "pane" }] }, { maxCols: 3, now, where: { workspace: "" }, name: (i) => i.appId, id: "e1" })!;
  localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, now)));
};
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);

beforeEach(() => { localStorage.clear(); __resetRecallForTests(); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); labRecall.value = false; __resetRecallForTests(); });

it("is not shown with the lab off", () => {
  seed();
  act(() => render(h(RecallSection, {}), root));
  expect(root.textContent).toBe("");
  expect(localStorage.getItem(RECALL_KEY)).not.toBeNull();
});

it("with the lab on, says how many layouts are kept and forgets them after a confirm", () => {
  seed();
  labRecall.value = true;
  act(() => render(h(RecallSection, {}), root));
  expect(root.textContent).toContain("Layout history");
  expect(root.textContent).toContain("1 layout kept.");
  act(() => button("Forget layout history")!.click());
  expect(localStorage.getItem(RECALL_KEY)).not.toBeNull(); // nothing is deleted before the confirm
  act(() => button("Forget")!.click());
  expect(localStorage.getItem(RECALL_KEY)).toBeNull();
  expect(root.textContent).toContain("Nothing is kept yet.");
  expect(button("Forget layout history")!.disabled).toBe(true);
});
