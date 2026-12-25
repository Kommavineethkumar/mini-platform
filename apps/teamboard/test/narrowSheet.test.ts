// An open task in a narrow pane (taskSheet.css): the date's shortcuts stay side by side, and Save stays on the line of Close.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
const css = readFileSync(new URL("../src/taskSheet.css", import.meta.url), "utf8"), app = readFileSync(new URL("../src/TaskSheet.tsx", import.meta.url), "utf8");
const narrow = css.slice(css.indexOf("@media (max-width: 440px)"));

it("gives the values more room, and starts what goes with the date under its shortcuts", () => {
  expect(narrow).toContain(".kv { grid-template-columns: max(80px, 4.8em) minmax(0, 1fr);");
  expect(narrow).toContain(".due-time { margin-inline-start: 0; }");
});

it("puts the long button of the foot on its own line, as the foot is written: a space, that button, More, Close, Save", () => {
  expect(narrow).toContain(".df > .grow:empty + .btn:has(+ .ib) { order: -1; flex: 1 0 100%; }");
  expect(app).toMatch(/<span class="grow" \/>\s*\{run\}\s*\{moreButton\}\s*<Button disabled=\{saving\} onClick=\{close\}>[^\n]*\n\s*<Button kind="primary"/);
});
