// Pinch to shorten (Labs, `labsZoom`) in Reader: with no zoom nothing changes; with it, the length switch and a pinch shorten
// the article through the condenser (the article's own words, kind "article"), a second pinch leaves one line, a spread brings
// it back, highlights are sent as passages to keep, and a private tab asks before anything is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { CondenseRequest, CondenseResult } from "@mini/types";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";
import { extractFromHtml, type Article } from "../core/reader";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
vi.mock("../state", () => ({ settings }));
vi.mock("../mini", () => ({ mini: { kv: {}, intents: { send: async () => ({ ok: true }) } } }));
vi.mock("../live", () => ({ quietToast: () => undefined }));
vi.mock("../clipboard", () => ({ copyText: async () => true }));

const { ReaderControls, ReaderView, DEFAULT_READER } = await import("./Reader");

const long = "The river ran past the mill all summer, and every morning the miller walked down to the water to see how high it stood before he opened the gates and let the wheel turn for the day's work.";
const article: Article & { url: string } = {
  url: "https://example.com/mill",
  title: "The mill",
  byline: "", siteName: "", minutes: 1, words: 80,
  text: "",
  blocks: [{ t: "p", text: long }, { t: "p", text: long.replace("summer", "winter") }],
};

const calls: CondenseRequest[] = [];
const condenser = {
  text: async (req: CondenseRequest): Promise<CondenseResult> => {
    calls.push(req);
    const text = req.level === "short" ? "The miller checked the river every morning before opening the gates." : "The miller watched the river.";
    return { text, level: req.level, words: text.split(" ").length, sourceWords: 80, unchanged: false };
  },
};

let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (zoom?: { private: boolean }) => {
  await act(async () => { render(h(ReaderView, { article, prefs: DEFAULT_READER, zoom: zoom ? { condenser, private: zoom.private } : undefined }), root); });
  await settle();
};
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => { await act(async () => { button(text)!.click(); }); await settle(); };
const pinch = async (dir: "in" | "out") => {
  // One step per gesture: a new gesture starts once the last one has been quiet for a moment.
  await act(async () => { await new Promise((r) => setTimeout(r, 360)); });
  const el = root.querySelector(".reader")!;
  await act(async () => {
    const ev = new WheelEvent("wheel", { deltaY: dir === "in" ? 120 : -120, bubbles: true, cancelable: true });
    Object.defineProperty(ev, "ctrlKey", { value: true });
    el.dispatchEvent(ev);
  });
  await settle();
};

beforeEach(() => { calls.length = 0; root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

it("keeps article steps numbered and bullets together in ordinary Reader", async () => {
  const html = `<!doctype html><html><head><title>Mill instructions</title></head><body><article>
    <p>${long} ${long}</p>
    <ol><li>Check the river level.</li><li>Open the appropriate gate.</li></ol>
    <ol><li>Read the day’s log.</li></ol>
    <ul><li>Boots</li><li>Gloves</li></ul>
    <p>${long} ${long}</p>
    <ol><li>Close the gate after milling.</li></ol>
  </article></body></html>`;
  const extracted = extractFromHtml(html);
  if (!extracted) throw new Error("Expected readable fixture article");
  await act(() => render(h(ReaderView, { article: { ...extracted, url: article.url }, prefs: DEFAULT_READER }), root));
  const lists = [...root.querySelectorAll(".reader-in :is(ol,ul)")];
  expect(lists.map(list => [list.localName, [...list.children].map(item => item.textContent)])).toEqual([
    ["ol", ["Check the river level.", "Open the appropriate gate."]],
    ["ol", ["Read the day’s log."]],
    ["ul", ["Boots", "Gloves"]],
    ["ol", ["Close the gate after milling."]],
  ]);
  expect([...root.querySelectorAll("li[data-b]")].map(item => Number(item.getAttribute("data-b")))).toEqual(
    extracted.blocks.flatMap((block, index) => block.t === "li" ? [index] : []),
  );
});

it("preserves the deeper heading outline in ordinary Reader", async () => {
  const html = `<!doctype html><html><head><title>Mill instructions</title></head><body><article>
    <h1>Mill instructions</h1><p>${long} ${long}</p>
    <h2>Maintenance</h2><p>${long}</p>
    <h3>Gate assembly</h3><p>${long}</p>
    <h4>Gate fittings</h4><p>${long}</p>
    <h5>Fasteners</h5><p>${long}</p>
    <h6>Locking pin</h6><p>${long}</p>
  </article></body></html>`;
  const extracted = extractFromHtml(html);
  if (!extracted) throw new Error("Expected readable fixture article");
  await act(() => render(h(ReaderView, { article: { ...extracted, url: article.url }, prefs: DEFAULT_READER }), root));
  const outline = [...root.querySelectorAll(".reader-in :is(h1,h2,h3,h4,h5,h6)")];
  expect(outline.filter(heading => heading.localName === "h1").map(heading => heading.textContent)).toEqual(["Mill instructions"]);
  expect(outline.filter(heading => heading.textContent !== "Mill instructions").map(heading => [heading.localName, heading.textContent])).toEqual([
    ["h2", "Maintenance"], ["h3", "Gate assembly"], ["h4", "Gate fittings"], ["h5", "Fasteners"], ["h6", "Locking pin"],
  ]);
  expect(outline.flatMap(heading => heading.hasAttribute("data-b") ? [Number(heading.getAttribute("data-b"))] : [])).toEqual(
    extracted.blocks.flatMap((block, index) => block.t === "h" ? [index] : []),
  );
});

describe("Reader: Pinch to shorten", () => {
  it("adds nothing with the switch off", async () => {
    await show();
    expect(button("Short")).toBeUndefined();
    expect(root.querySelector(".zoom-region")).toBeNull();
    expect(root.querySelectorAll("[data-b]").length).toBe(2);
  });

  it("shortens the article's words from the length switch, and shows it all again", async () => {
    await show({ private: false });
    await press("Short");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ level: "short", kind: "article" });
    expect(calls[0]!.text).toBe(`${article.blocks[0]!.text}\n\n${article.blocks[1]!.text}`);
    expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toContain("The miller checked the river");
    expect(root.querySelectorAll("[data-b]").length).toBe(0);
    await press("Full");
    expect(root.querySelector(".zoom-text")).toBeNull();
    expect(root.querySelectorAll("[data-b]").length).toBe(2);
  });

  it("does not announce unchanged cached Short text as shortened", async () => {
    const blocks = [
      { t: "p" as const, text: `${long} ${long}` },
      { t: "p" as const, text: `${long.replace("summer", "winter")} ${long}` },
    ];
    const source = blocks.map(block => block.text).join("\n\n");
    const words = (text: string) => text.trim().split(/\s+/).length;
    const sourceWords = words(source);
    const eligible = { ...article, url: "https://reader-pinch.fixture.invalid/unchanged", blocks, text: source, words: sourceWords };
    const shorter = "The miller checked the gates every morning.";
    const statusNode = () => root.querySelector('.zoom-region [role="status"]');
    const status = () => statusNode()?.textContent?.trim() ?? "";
    const full = () => [...root.querySelectorAll(".zoom-region [data-b]")].map(block => block.textContent);
    const runCached = async (unchanged: boolean) => {
      const text = unchanged ? source : shorter;
      const receipt: CondenseResult = { text, level: "short", words: words(text), sourceWords, unchanged };
      const peek = vi.fn((wanted: string, level: CondenseRequest["level"], kind?: CondenseRequest["kind"]) =>
        wanted === source && level === "short" && kind === "article" ? receipt : undefined);
      const generate = vi.fn(async (_request: CondenseRequest): Promise<CondenseResult> => {
        throw new Error("This Reader fixture only projects cached Short receipts.");
      });
      await act(() => {
        render(h(ReaderView, { key: unchanged ? "unchanged" : "changed", article: eligible, prefs: DEFAULT_READER,
          zoom: { condenser: { peek, text: generate }, private: false } }), root);
      });
      await settle();
      expect(full()).toEqual(blocks.map(block => block.text));
      expect(peek).not.toHaveBeenCalled();
      expect(button("Short")).toBeDefined();
      const announcement = statusNode();
      expect(announcement).not.toBeNull();
      expect(announcement?.textContent).toBe("");
      await press("Short");
      expect(statusNode()).toBe(announcement);
      expect(peek).toHaveBeenCalledExactlyOnceWith(source, "short", "article", []);
      expect(generate).not.toHaveBeenCalled();
    };

    expect(sourceWords).toBeGreaterThanOrEqual(80);
    await runCached(true);
    expect(full()).toEqual(blocks.map(block => block.text));
    expect(root.querySelector(".zoom-shrunk")).toBeNull();
    const unchangedAnnouncement = status();

    await runCached(false);
    expect(full()).toEqual([]);
    expect(root.querySelector(".zoom-shrunk .zoom-text .zoom-sr")?.textContent).toBe(shorter);
    expect(button("Short")?.getAttribute("aria-selected")).toBe("true");
    expect(status()).toBe("Article: shortened");
    expect(unchangedAnnouncement).toBe("Article: full text unchanged");

    const announcement = statusNode();
    const showAll = button("Show all");
    expect(showAll).toBeDefined();
    await act(() => { showAll?.focus(); });
    await press("Show all");
    expect(full()).toEqual(blocks.map(block => block.text));
    expect(statusNode()).toBe(announcement);
    expect(status()).toBe("");
    expect(document.activeElement).toBe(button("Shorten again"));
    expect(calls).toEqual([]);
  });

  it("opens a new article in full without automatically shortening its text", async () => {
    await show({ private: false });
    await press("Short");
    expect(calls).toHaveLength(1);
    const second = { ...article, url: "https://example.com/field", title: "A new page",
      blocks: [{ t: "p" as const, text: `This new article should stay full until I choose to shorten it. ${long}`.trim() }, { t: "p" as const, text: long }] };
    await act(async () => render(h(ReaderView, { article: second, prefs: DEFAULT_READER, zoom: { condenser, private: false } }), root));
    await settle();
    expect(calls).toHaveLength(1);
    expect(root.querySelector("[data-b]")?.textContent).toBe(second.blocks[0]?.text);
    await press("Short");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.text).toBe(second.blocks.map(block => block.text).join("\n\n"));
  });

  it("steps by pinch: short, then one line, then back out", async () => {
    await show({ private: false });
    await pinch("in");
    expect(calls.at(-1)?.level).toBe("short");
    await pinch("in");
    expect(calls.at(-1)?.level).toBe("line");
    expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toBe("The miller watched the river.");
    await pinch("out");
    expect(root.querySelector(".zoom-text .zoom-sr")?.textContent).toContain("checked the river");
  });

  it("asks before a private tab's article goes to the model", async () => {
    await show({ private: true });
    await press("Short");
    expect(calls).toHaveLength(0);
    expect(root.textContent).toContain("This is a private tab. Shorten it with your model anyway?");
    await press("Shorten");
    expect(calls).toHaveLength(1);
  });

  it("asks again before shortening changed private text at the same address", async () => {
    await show({ private: true });
    await press("Short");
    await press("Shorten");
    expect(calls).toHaveLength(1);
    const changed = { ...article, blocks: [{ t: "p" as const, text: `A new private revision. ${long}` }, { t: "p" as const, text: long }] };
    await act(async () => render(h(ReaderView, { article: changed, prefs: DEFAULT_READER, zoom: { condenser, private: true } }), root));
    await settle();
    expect(calls).toHaveLength(1);
    expect(root.textContent).toContain("This is a private tab. Shorten it with your model anyway?");
    await press("Shorten");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.text).toBe(changed.blocks.map(block => block.text).join("\n\n"));
  });

  it("is a boolean app setting, off by default", async () => {
    expect(DEFAULT_SETTINGS.labsZoom).toBe(false);
    const manifest = (await import("../../manifest.json")).default as { settings: { key: string }[]; capabilities: { id: string }[] };
    expect(manifest.settings.find((s) => s.key === "labsZoom")).toMatchObject({ type: "boolean", default: false });
    expect(manifest.capabilities.some((c) => c.id === "condense")).toBe(true);
    expect(manifest.capabilities.some((c) => c.id === "model")).toBe(false);
  });
});

it("keeps each of the Reader appearance changes made before repaint", async () => {
  const changed = vi.fn();
  await act(() => render(h(ReaderControls, { prefs: DEFAULT_READER, typeset: true, onChange: changed, onAsk() {} }), root));
  const mono = button("Mono");
  const sepia = root.querySelector<HTMLButtonElement>('button[aria-label="Sepia"]');
  const size = root.querySelector<HTMLInputElement>('input[aria-label="Text size"]');
  const justify = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!mono || !sepia || !size || !justify) throw new Error("Missing Reader appearance controls");
  await act(() => {
    mono.click(); sepia.click();
    size.value = "24";
    size.dispatchEvent(new Event("input", { bubbles: true }));
    justify.click();
  });
  expect(changed).toHaveBeenLastCalledWith({ font: "mono", theme: "sepia", size: 24, justify: false });
});
