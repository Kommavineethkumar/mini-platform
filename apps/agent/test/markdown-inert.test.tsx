// @vitest-environment happy-dom
// A teammate's answer (`<Markdown inert>`, team/TeamChats.tsx) reads like any answer and can act on nothing here.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Markdown } from "../src/ui/markdown";
import { installFileOpen } from "../src/ui/openPlace";
import { installToTerminal } from "../src/ui/toTerminal";

const root = document.body.appendChild(document.createElement("div"));
// A Mini with the Editor and the Terminal in it, so the person's own answers do offer both.
const c = () => ({
  subscribe: () => () => {}, state: { actions: [{ id: "terminal.run.v1", appId: "dev.mini.terminal" }, { id: "files.search.v1", appId: "dev.mini.files" }] },
  mini: { context: { workspace: "w1" }, settings: {}, cap: async () => ({ exists: true, kind: "file", size: 1, mtime: 1 }), ui: {} },
}) as never;
let stops: (() => void)[] = [];
beforeEach(() => { stops = [installFileOpen(c()), installToTerminal(c())] as (() => void)[]; });
afterEach(async () => { await act(() => render(null, root)); for (const stop of stops) stop(); });
const TEXT = [
  "# Plan", "Open `src/main.ts:12` or src/other.ts:4 and [the file](/etc/passwd).", "- see `src/list.ts:3`", "", "| a | b |", "| - | - |", "| `src/cell.ts:9` | x |", "", "> quoted src/quote.ts:7", "",
  "```sh", "rm -rf ~", "```", "", "See https://example.com/page and ![shot](https://example.com/track.png).",
].join("\n");
const show = async (inert: boolean) => { await act(() => render(<Markdown text={TEXT} inert={inert} />, root)); return [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.title ?? b.textContent ?? ""); };

it("offers Copy, and neither Terminal, the command bar nor a file of this computer", async () => {
  const own = await show(false);
  expect(own.some((l) => /terminal/i.test(l))).toBe(true);
  expect(root.querySelectorAll("[data-file]").length).toBeGreaterThan(4);
  await act(() => render(null, root));
  const theirs = await show(true);
  expect(theirs).toEqual(["Copy table", "Copy sh code"]);
  expect([...root.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(expect.arrayContaining(["https://example.com/page"]));
  expect([...root.querySelectorAll("a")].every((a) => /^https:/.test(a.getAttribute("href") ?? ""))).toBe(true);
  expect(root.querySelector("img, iframe, script, [data-file]")).toBeNull();
  for (const kept of ["Plan", "src/main.ts:12", "src/list.ts:3", "src/cell.ts:9", "src/quote.ts:7", "rm -rf ~"]) expect(root.textContent).toContain(kept);
  // The next answer of the person's own is as it was.
  await act(() => render(null, root));
  expect(await show(false)).toEqual(own);
});
