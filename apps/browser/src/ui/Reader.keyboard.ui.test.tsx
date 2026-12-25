// Reader without a mouse: Tab reaches the article so the keys can scroll it, and the highlights rail keeps the place when one goes.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { Article } from "../core/reader";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
vi.mock("../mini", () => ({ mini: {
  kv: {}, app: { id: "dev.mini.browser" }, context: { workspace: "w1" }, intents: { send: async () => ({ ok: true }) }, ui: { openView: () => {} }, on: () => () => {},
} }));
vi.mock("../live", () => ({ quietToast: () => {} }));

const { ReaderView, DEFAULT_READER } = await import("./Reader");
const { TypesetView } = await import("./Typeset");
const S = await import("../highlights");

const article: Article & { url: string } = {
  url: "https://example.com/walden",
  title: "Where I Lived",
  byline: "", siteName: "", minutes: 1, words: 30,
  text: "",
  blocks: [
    { t: "p", text: "I went to the woods because I wished to live deliberately." },
    { t: "p", text: "Our life is frittered away by detail. Simplify, simplify." },
    { t: "quote", text: "Time is but the stream I go a-fishing in." },
  ],
};

function memKv() {
  const m = new Map<string, unknown>();
  return { m, async get<T>(k: string) { return m.get(k) as T | undefined; }, async set(k: string, v: unknown) { m.set(k, structuredClone(v)); } };
}

let root: HTMLElement;
let kv: ReturnType<typeof memKv>;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const page = { url: article.url, title: article.title };
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  kv = memKv();
  S.resetHighlightsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS, labsGathered: true };
});
afterEach(() => { render(null, root); root.remove(); });
const show = async () => { await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER, gather: page }), root); }); await settle(); };
const focused = () => document.activeElement as HTMLElement;
const button = (name: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>(".hl-rail button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name); if (!b) throw new Error(`no ${name}`); return b; };
/** Focus a control and press it, as Enter does. */
const press = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await settle(); };
const mark = (text: string) => { const start = (article.blocks[0]?.text ?? "").indexOf(text); return S.highlight(page, [{ block: 0, start, end: start + text.length, text }], "yellow"); };

it("lets the keyboard scroll a wide table and long lines of code sideways", async () => {
  const wide = { ...article, blocks: [{ t: "table", rows: [["Year", "Rain"], ["1845", "12"]], head: true }, { t: "code", text: "const woods = 1;" }] } as unknown as typeof article;
  await act(async () => { render(h(ReaderView, { article: wide, prefs: DEFAULT_READER, gather: page }), root); });
  await settle();
  expect(root.querySelector<HTMLElement>(".reader-table")?.tabIndex).toBe(0);
  expect(root.querySelector(".reader-table")?.getAttribute("aria-label")).toBe("Table");
  expect(root.querySelector<HTMLElement>("pre")?.tabIndex).toBe(0);
});

it("lets Tab reach the article, plain or typeset, with a ring that its own edge cannot cut", async () => {
  await show();
  expect(root.querySelector<HTMLElement>("article.reader")?.tabIndex).toBe(0);
  await act(async () => { render(h(TypesetView, { article, prefs: DEFAULT_READER, gathered: false }), root); });
  expect(root.querySelector<HTMLElement>(".reader.typeset")?.tabIndex).toBe(0);
  expect(readFileSync("src/ui/styles.css", "utf8")).toMatch(/\n\.reader:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -2px; \}/);
});

it("moves to the next highlight after one is removed, and to the rail after the last", async () => {
  await show();
  for (const text of ["I went", "to the woods", "deliberately"]) await act(async () => { await mark(text); });
  await settle();
  const removes = () => [...root.querySelectorAll<HTMLElement>('.hl-acts button[aria-label="Remove"]')];
  expect(removes()).toHaveLength(3);
  await press(removes()[1] as HTMLElement);
  expect(removes()).toHaveLength(2);
  expect(focused()).toBe(removes()[1]);
  await press(focused());
  expect(focused()).toBe(removes()[0]);
  await press(focused());
  expect(focused()).toBe(root.querySelector(".hl-rail"));
});

it("opens the Remove all question on Keep, and hands focus back or on", async () => {
  await show();
  for (const text of ["I went", "deliberately"]) await act(async () => { await mark(text); });
  await settle();
  await press(button("Remove all"));
  expect(focused()).toBe(button("Keep"));
  await press(focused());
  expect(focused()).toBe(button("Remove all"));
  await press(focused());
  await press(button("Remove all"));
  expect(root.querySelectorAll(".hl-card")).toHaveLength(0);
  expect(focused()).toBe(root.querySelector(".hl-rail"));
});
