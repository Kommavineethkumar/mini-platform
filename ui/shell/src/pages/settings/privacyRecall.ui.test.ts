// @vitest-environment happy-dom
// Settings, Privacy and data: "Delete layout history" (Half-remembered, labs.recall) shows only with the lab on, and
// forgetting asks first, then deletes the record on this device.
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { RecallSection } from "./PrivacyRecall";
import { labRecall } from "../../state/labs";
import { RECALL_KEY, RECALL_TITLES_KEY, captureRecall, emptyRecall, noteRecall } from "../../state/layoutRecall";
import { __resetRecallForTests } from "../../state/layoutRecallStore";

let root: HTMLElement;
const now = Date.now();
const seed = () => {
  const e = captureRecall({ mode: 2, items: [{ id: "a", appId: "browser", viewId: "main", slot: "pane" }, { id: "b", appId: "notes", viewId: "main", slot: "pane" }] }, { maxCols: 3, now, where: { workspace: "" }, name: (i) => i.appId, id: "e1" })!;
  localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, now)));
};
const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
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
  act(() => button("Delete layout history")!.click());
  expect(localStorage.getItem(RECALL_KEY)).not.toBeNull(); // nothing is deleted before the confirm
  act(() => button("Delete")!.click());
  expect(localStorage.getItem(RECALL_KEY)).toBeNull();
  expect(root.textContent).toContain("Nothing is kept yet.");
  expect(button("Delete layout history")!.disabled).toBe(true);
});

it("Keep titles too is off until pressed, and turning it off takes out the titles kept", () => {
  const e = must(captureRecall({ mode: 1, items: [{ id: "n", appId: "notes", viewId: "main", slot: "pane" }] }, { maxCols: 3, now, where: { workspace: "" }, name: () => "Notes", id: "t1", title: () => "Atlas launch notes" }), "the entry");
  localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, now)));
  labRecall.value = true;
  act(() => render(h(RecallSection, {}), root));
  const toggle = () => must(root.querySelector<HTMLElement>('[aria-label="Keep titles too"]'), "Keep titles too");
  expect(root.textContent).toContain("Off. Only apps, places and times are kept.");
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  act(() => toggle().click());
  expect(localStorage.getItem(RECALL_TITLES_KEY)).toBe("1");
  expect(root.textContent).toContain("Titles are kept from the next layout.");
  act(() => toggle().click());
  expect(localStorage.getItem(RECALL_TITLES_KEY)).toBeNull();
  expect(localStorage.getItem(RECALL_KEY)).not.toContain("Atlas");
  expect(root.textContent).toContain("1 layout kept.");
});
