// @vitest-environment happy-dom
// Stain in the Editor, in the app (round seventy-nine): with the shell's word that values in the open file came from web
// pages, the Markdown Preview marks each whole copy with where it came from and the code view shows one calm line above the
// text. The file is never written. Without the word (the lab off), nothing is marked and no line shows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { stainLab } from "../src/stainMarks";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), send: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, intents: { send: mocks.send }, context: { workspace: "ws-stain" }, on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} } } }));

const SITE = "harbourferries.example";
const WORDS = "From harbourferries.example: the Agent wrote this here from a web page.";
const MD = "# Ferry\n\nPay pay@harbourferries.example by Friday, see https://harbourferries.example/pay.\n\nNot xpay@harbourferries.example.\n";
const TXT = "refunds go to pay@harbourferries.example\n";
const VALUES = [{ value: "pay@harbourferries.example", origin: SITE }, { value: "https://harbourferries.example/pay", origin: SITE }];

let root: HTMLDivElement;
const click = async (el: HTMLElement | null | undefined) => {
  if (!el) throw new Error("Expected a clickable Editor control.");
  await act(async () => { el.click(); });
};
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await vi.waitFor(() => expect(row()).not.toBeNull());
  await click(row());
  await vi.waitFor(() => expect(root.querySelector(`.tabs [data-on="true"][title="${name}"]`)).not.toBeNull());
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).not.toBeNull());
};
const modeTab = (label: string) => [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === label);
const line = () => root.querySelector<HTMLElement>(".ed-stain-here");
const marks = () => [...root.querySelectorAll<HTMLElement>(".md .md-stain")];

beforeEach(async () => {
  mocks.list.mockResolvedValue([{ name: "notes.md", kind: "file" }, { name: "plain.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockImplementation(async (p: string) => (p.endsWith(".md") ? MD : TXT));
  mocks.write.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => { stainLab.set([]); render(null, root); }); root.remove(); });

it("marks each whole copy in the Markdown Preview with where it came from, and writes nothing", async () => {
  stainLab.set(VALUES);
  await open("notes.md");
  await click(modeTab("Preview"));
  await vi.waitFor(() => expect(marks()).toHaveLength(2));
  expect(marks().map((m) => m.textContent)).toEqual(["pay@harbourferries.example", "https://harbourferries.example/pay"]);
  // The first mark is pressable (round eighty); the one inside the link keeps the link's press and its own words.
  expect(marks()[0]?.getAttribute("title")).toBe(`${WORDS} Press to see what Mini kept from web pages.`);
  expect(marks()[0]?.getAttribute("aria-description")).toBe(`${WORDS} Press to see what Mini kept from web pages.`);
  expect(marks()[0]?.tagName).toBe("BUTTON");
  expect(marks()[1]?.tagName).toBe("MARK");
  expect(marks()[1]?.getAttribute("title")).toBe(WORDS);
  expect(marks()[1]?.getAttribute("aria-description")).toBe(WORDS);
  // A press asks Mini's window to show what Stain kept for that value, and writes nothing.
  const posted = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {});
  await click(marks()[0]);
  expect(posted.mock.calls.map(([m]) => m).filter((m) => (m as { type?: string }).type === "stain.show")).toEqual([{ mini: 1, type: "stain.show", value: "pay@harbourferries.example", origin: SITE }]);
  posted.mockRestore();
  expect(marks()[1]?.closest("a")?.getAttribute("href")).toBe("https://harbourferries.example/pay");
  expect(root.querySelector(".md")?.textContent).toContain("Not xpay@harbourferries.example.");
  // The line belongs to the code view, not the Preview.
  expect(line()).toBeNull();
  expect(mocks.write).not.toHaveBeenCalled();
});

it("shows one calm line above the code, follows the shell's word, and none with the lab off", async () => {
  await open("plain.txt");
  expect(line()).toBeNull();
  await act(async () => { stainLab.set(VALUES); });
  await vi.waitFor(() => expect(line()?.textContent).toBe("1 value here came from a web page: harbourferries.example"));
  expect(line()?.getAttribute("role")).toBe("note");
  expect(root.querySelectorAll(".ed-stain-here")).toHaveLength(1);
  await open("notes.md");
  await vi.waitFor(() => expect(line()?.textContent).toBe("2 values here came from web pages: harbourferries.example"));
  await act(async () => { stainLab.set([]); });
  expect(line()).toBeNull();
  expect(mocks.write).not.toHaveBeenCalled();
});
