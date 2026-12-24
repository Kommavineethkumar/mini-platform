// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { labSeams, resetLabsForTest } from "../../state/labs";
import { clearSeams, recordSeam } from "../../state/seamsSession";
import { SEAMS_SHOWN, SeamsThisSession } from "./LabSeams";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); labSeams.value = true; });
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); resetLabsForTest(); });

it("says nothing has crossed, then lists each pair as it crosses", () => {
  act(() => render(h(SeamsThisSession, {}), root));
  expect(root.querySelector('[aria-label="What moved between panes this session"]')).not.toBeNull();
  expect(root.textContent).toContain("Nothing has moved between panes yet");
  act(() => { recordSeam({ from: { app: "dev.mini.browser", item: "b1" }, to: { app: "dev.mini.notes", item: "n1" }, kind: "share", content: "link" }); });
  const rows = [...root.querySelectorAll("[data-seam-pair]")].map((n) => n.textContent);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatch(/^Browser → Notes: 1 link, last at /); // no apps loaded here: Mini knows its own by their ids
});

it("lists at most a few pairs and counts the rest", () => {
  for (let i = 0; i < SEAMS_SHOWN + 2; i++) recordSeam({ from: { app: "dev.mini.browser", item: "b1" }, to: { app: `app.${i}` }, kind: "share", content: "text" }, i);
  act(() => render(h(SeamsThisSession, {}), root));
  expect(root.querySelectorAll("[data-seam-pair]")).toHaveLength(SEAMS_SHOWN);
  expect(root.textContent).toContain("And 2 more.");
});
