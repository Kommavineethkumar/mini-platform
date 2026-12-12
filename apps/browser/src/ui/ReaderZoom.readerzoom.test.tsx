// Pinch to shorten (Labs, `labsZoom`): the unhappy paths: a private tab's consent is not carried to another article,
// a slow answer arriving after the person zoomed back or turned the lab off is dropped, errors can be retried.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { CondenseRequest, CondenseResult } from "@mini/types";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import type { Article } from "../core/reader";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
vi.mock("../mini", () => ({ mini: { kv: {}, intents: { send: async () => ({ ok: true }) } } }));
vi.mock("../live", () => ({ quietToast: () => undefined }));
vi.mock("../clipboard", () => ({ copyText: async () => true }));

const { ReaderView, DEFAULT_READER } = await import("./Reader");

const long = "The river ran past the mill all summer, and every morning the miller walked down to the water to see how high it stood before he opened the gates for the day, and then he went back up the hill to breakfast and the long work of the mill. ".repeat(3);
const mk = (url: string): Article & { url: string } => ({ url, title: "The mill", byline: "", siteName: "", minutes: 1, words: 120, text: "", blocks: [{ t: "p", text: long }, { t: "p", text: `${long}again` }] });

type Pending = { req: CondenseRequest; resolve(r: CondenseResult): void; reject(e: Error): void };
let pending: Pending[] = [];
const condenser = {
  text: (req: CondenseRequest) => new Promise<CondenseResult>((resolve, reject) => { pending.push({ req, resolve, reject }); }),
};
const result = (text: string): CondenseResult => ({ text, level: "short", words: text.split(" ").length, sourceWords: 120, unchanged: false });

let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const view = (article: Article & { url: string }, zoom?: { private: boolean }) =>
  h(ReaderView, { article, prefs: DEFAULT_READER, zoom: zoom ? { condenser, private: zoom.private } : undefined });
const show = async (article: Article & { url: string }, zoom?: { private: boolean }) => { await act(async () => { render(view(article, zoom), root); }); await settle(); };
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => { await act(async () => { button(text)?.click(); }); await settle(); };

beforeEach(() => { pending = []; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("Reader: Pinch to shorten, unhappy paths", () => {
  it("does not carry a private tab's consent to another article", async () => {
    await show(mk("https://a.test/1"), { private: true });
    await press("Short");
    await press("Shorten");
    expect(pending).toHaveLength(1);
    await show(mk("https://a.test/2"), { private: true });
    await press("Short");
    expect(pending).toHaveLength(1);
    expect(root.textContent).toContain("This is a private tab.");
  });

  it("does not shorten replacement article text at the same address without a new choice", async () => {
    const article = mk("https://same.test/report");
    await show(article, { private: false });
    await press("Short");
    expect(pending).toHaveLength(1);
    const second = { ...article, blocks: [{ t: "p" as const, text: `Updated article: ${long}` }] };
    await show(second, { private: false });
    const unsolicited = pending.length;
    await act(async () => { pending[0]?.resolve(result("This is the old summary.")); });
    await settle();
    expect(unsolicited).toBe(1);
    expect(root.textContent).toContain("Updated article:");
    expect(root.textContent).not.toContain("This is the old summary.");
    await press("Short");
    expect(pending).toHaveLength(2);
    expect(pending[1]?.req.text).toContain("Updated article:");
  });

  it("drops a slow answer that arrives after the person went back to full", async () => {
    await show(mk("https://a.test/1"), { private: false });
    await press("Short");
    await press("Full");
    await act(async () => { pending[0]?.resolve(result("Late words.")); });
    await settle();
    expect(root.querySelector(".zoom-text")).toBeNull();
    expect(root.querySelectorAll("[data-b]").length).toBe(2);
  });

  it("drops a slow answer after the lab is turned off, and makes no call while off", async () => {
    await show(mk("https://a.test/1"), { private: false });
    await press("Short");
    await show(mk("https://a.test/1"));
    await act(async () => { pending[0]?.resolve(result("Late words.")); });
    await settle();
    expect(root.querySelector(".zoom-text")).toBeNull();
    expect(root.querySelector(".zoom-region")).toBeNull();
    expect(pending).toHaveLength(1);
    await show(mk("https://a.test/1"), { private: false });
    expect(root.querySelector(".zoom-text")).toBeNull();
    expect(pending).toHaveLength(1);
  });

  it("shows a model error with a way to try again, and keeps the article readable", async () => {
    await show(mk("https://a.test/1"), { private: false });
    await press("Short");
    await act(async () => { pending[0]?.reject(new Error("No model is set up.")); });
    await settle();
    expect(root.textContent).toContain("No model is set up.");
    expect(root.querySelectorAll("[data-b]").length).toBe(2);
    await press("Try again");
    expect(pending).toHaveLength(2);
    await act(async () => { pending[1]?.resolve(result("Short now.")); });
    await settle();
    expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toBe("Short now.");
  });
});
