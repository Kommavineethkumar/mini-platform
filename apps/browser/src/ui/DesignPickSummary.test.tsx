import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { DesignPickSummary } from "./DesignPickSummary";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const chips = () => [...root.querySelectorAll(".dp-summary-chip")] as HTMLElement[];

it("says how many parts are picked and how many have a note", () => {
  render(h(DesignPickSummary, { count: 2, noted: 1, limit: 10 }), root);
  expect(chips().map((c) => c.textContent)).toEqual(["2 of 10 parts", "1 with a note"]);
  expect(chips()[1].dataset.tone).toBeUndefined();
});

it("marks a full draft and one where every part has a note", () => {
  render(h(DesignPickSummary, { count: 3, noted: 3, limit: 3 }), root);
  expect(chips().map((c) => c.textContent)).toEqual(["3 of 3 parts (full)", "3 with a note"]);
  expect(chips()[0].dataset.tone).toBe("full");
  expect(chips()[1].dataset.tone).toBe("done");
});

it("says when nothing is written yet", () => {
  render(h(DesignPickSummary, { count: 1, noted: 0, limit: 10 }), root);
  expect(chips()[1].textContent).toBe("No notes yet");
});
