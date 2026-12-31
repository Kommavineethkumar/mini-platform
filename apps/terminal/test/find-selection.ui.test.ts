// @vitest-environment happy-dom
// What the person selects while the find bar is open stays selected when more is printed. The real `LiveSession`, xterm and search addon.
import { afterEach, expect, it } from "vitest";
import { LiveSession } from "../src/live";
import { DEFAULTS } from "../src/settings";

let session: LiveSession | undefined;
afterEach(() => { session?.dispose(); session = undefined; });

async function searched() {
  const host = document.createElement("div"), none = () => {}, results: [number, number][] = [];
  document.body.appendChild(host);
  const s = new LiveSession(host, { dark: true, settings: { ...DEFAULTS, renderer: "dom" }, os: "linux", hooks: {
    onSelection: none, onContextMenu: none, onAskAgent: none, onCopied: none, onExit: none, onFind: none, onFindStep: none, onZoom: none,
    onConfirmPaste: () => Promise.resolve(false), onLink: none, onFindResults: (index, count) => { results.push([index, count]); },
  } });
  session = s;
  s.show();
  const print = async (text: string) => { await new Promise<void>((done) => { s.term.write(text, done); }); await new Promise((done) => setTimeout(done, 300)); };
  await print("error one\r\nplain words\r\nand more\r\nerror two\r\n");
  await s.find("error", { caseSensitive: false, regex: false }, -1, true);
  expect([s.term.getSelection(), results.at(-1)]).toEqual(["error", [1, 2]]);
  const press = () => s.el.dispatchEvent(new MouseEvent("mousedown", { button: 0 }));
  const release = () => document.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));
  return { s, results, print, press, release };
}

it("new output does not select a match in place of what the person selected, and is counted", async () => {
  const { s, results, print, press, release } = await searched();
  press(); s.term.select(0, 1, s.term.cols + 3); release();
  const own = s.term.getSelection();
  expect(own.replace(/\r/g, "")).toBe("plain words\nand");
  await print("error three\r\n");
  expect(s.term.getSelection()).toBe(own);
  expect(results.at(-1)?.[1]).toBe(3);
  // The search goes on from there.
  await s.find("error", { caseSensitive: false, regex: false }, 1);
  expect(s.term.getSelection()).toBe("error");
});

it("nor while they are still selecting; the new matches are counted once they let go", async () => {
  const { s, results, print, press, release } = await searched();
  press(); s.term.select(0, 1, 5);
  await print("error three\r\n");
  expect([s.term.getSelection(), results.at(-1)?.[1]]).toEqual(["plain", 2]);
  release();
  expect([s.term.getSelection(), results.at(-1)?.[1]]).toEqual(["plain", 3]);
  await print("error four\r\n");
  expect(results.at(-1)?.[1]).toBe(4);
});

it("the match that was found stays selected as before", async () => {
  const { s, results, print } = await searched();
  await print("error three\r\n");
  expect([s.term.getSelection(), results.at(-1)]).toEqual(["error", [1, 3]]);
});
