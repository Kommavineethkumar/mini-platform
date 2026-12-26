// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { Appearance, Bar, Sidebar } from "../src/Chrome";
import { Reflow, Spans } from "../src/Reflow";
import { DEFAULT_PREFS } from "../src/core";
import { stepPage } from "../src/view/layout";
import { fixtureModel } from "./pdf-node";
import { buildModel, type PageInput } from "../src/reading/model";
import { searchModel } from "../src/reading/queries";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

describe("reflow article", async () => {
  const { model } = await fixtureModel("structured-fixture.pdf");

  it("renders the model as a labelled article with real headings, lists, code and a table region", async () => {
    await act(async () => { render(<Reflow model={model!} title="Doc Title" query="" fontPx={22} lineHeight={2} />, host); });
    const article = host.querySelector("article")!;
    expect(article.getAttribute("aria-label")).toBe("Doc Title, reading view");
    expect(article.style.fontSize).toBe("22px");
    expect(article.style.lineHeight).toBe("2");
    expect(host.querySelectorAll("h1")).toHaveLength(1);
    expect(host.querySelector("h3.rh")?.textContent).toBe("Structured Reflow Fixture");
    expect(host.querySelector("section[aria-label='Page 1']")).toBeTruthy();
    expect(host.querySelector("pre[aria-label='Code'] code")?.textContent).toContain("return a + b");
    expect(host.querySelector("section[aria-label=Table] table")).toBeTruthy();
    expect(host.querySelector("[role=math]")?.getAttribute("aria-label")).toBe("E = mc^2");
    expect(host.querySelector(".pagemark")?.getAttribute("aria-hidden")).toBe("true"); // the section already carries the page label
    expect(host.querySelector("blockquote")).toBeTruthy();
  });

  it("shows a matching first heading only once visually while preserving its level, block and highlights", async () => {
    await act(async () => { render(<Reflow model={model!} title=" Structured   Reflow Fixture " query="Reflow" fontPx={19} lineHeight={1.7} />, host); });
    const heading = host.querySelector("h3.rh")!;
    expect(host.querySelector("h1.sr")).toBeTruthy();
    expect(heading.textContent).toBe("Structured Reflow Fixture");
    expect(heading.getAttribute("data-block-id")).toBe(model!.pages[0].blocks[0].id);
    expect(heading.querySelector("mark")?.textContent).toBe("Reflow");
  });

  it("keeps the title visible while page one is pending, then removes the visual duplicate", async () => {
    const pending = { ...model!, pages: model!.pages.map((page, i) => i ? page : { ...page, blocks: [], pending: true as const }) };
    await act(async () => { render(<Reflow model={pending} title="Structured Reflow Fixture" query="" fontPx={19} lineHeight={1.7} />, host); });
    expect(host.querySelector("h1.rtitle")).toBeTruthy();
    await act(async () => { render(<Reflow model={model!} title="Structured Reflow Fixture" query="" fontPx={19} lineHeight={1.7} />, host); });
    expect(host.querySelector("h1.sr")).toBeTruthy();
    expect(host.querySelector("h3.rh")?.textContent).toBe("Structured Reflow Fixture");
  });

  it.each([
    ["return a + b", "code", "pre code"],
    ["mc^2", "equation", "[role=math]"],
  ])("highlights a Reading view match for %s where Find lists it", async (query, blockType, selector) => {
    if (!model) throw new Error("Expected a structured document");
    expect(searchModel(model, query).hits).toEqual(expect.arrayContaining([expect.objectContaining({ blockType })]));
    await act(async () => { render(<Reflow model={model} title="Doc Title" query={query} fontPx={22} lineHeight={2} />, host); });
    const block = host.querySelector(selector);
    expect(block?.querySelector("mark.hit")?.textContent).toBe(query);
    if (blockType === "equation") expect(block?.getAttribute("aria-label")).toBe("E = mc^2");
  });

  it.each(["ΜΕΣΟΣ", "μέσος"])("finds both Greek sigma forms and marks the original text for %s", async (query) => {
    const original = "Ο μέσος και ΜΕΣΟΣ.";
    const greek = buildModel([{
      pageNumber: 1, width: 612, height: 792,
      items: [{ str: original, transform: [12, 0, 0, 12, 72, 600], width: original.length * 6, fontName: "Times-Roman" }],
    }]);
    const hits = searchModel(greek, query);
    await act(() => render(<Reflow model={greek} title="Greek text" query={query} fontPx={19} lineHeight={1.7} />, host));
    expect(hits.total).toBe(2);
    expect([...host.querySelectorAll("mark.hit")].map(mark => mark.textContent)).toEqual(["μέσος", "ΜΕΣΟΣ"]);
    expect(host.querySelector(".rpage")?.textContent).toContain(original);
  });

  it("keeps the PDF's actual step numbers in Reading View and extracted text", async () => {
    const steps = ["4. Open the review", "5. Copy the reference", "8. Return to the checklist"];
    const page: PageInput = {
      pageNumber: 2, width: 612, height: 792,
      items: steps.map((str, index) => ({
        str, transform: [12, 0, 0, 12, 72, 700 - index * 14], width: str.length * 6, fontName: "Times-Roman",
      })),
    };
    const model = buildModel([page]);
    const priorIdentity = buildModel([{ ...page, items: page.items.map((item, i) => ({ ...item, str: `${i + 1}${item.str.slice(1)}` })) }]);
    await act(() => render(<Reflow model={model} title="Instructions" query="" fontPx={19} lineHeight={1.7} />, host));
    const list = model.blocks.find(block => block.type === "list");
    expect(list?.text).toBe(steps.join("\n"));
    expect(list?.id).toBe(priorIdentity.blocks.find(block => block.type === "list")?.id);
    expect([...host.querySelectorAll("ol li")].map(item => item.getAttribute("value"))).toEqual(["4", "5", "8"]);
  });

  it("highlights matches across styled spans without ever treating text as markup", async () => {
    await act(async () => { render(<p><Spans spans={[{ t: "a <b>nope</b> caf" }, { t: "é", b: true }, { t: " end" }]} query="CAFE" /></p>, host); });
    expect(host.querySelector("p")!.textContent).toBe("a <b>nope</b> café end");
    expect(host.querySelector("b b, p > b")).toBeTruthy(); // the bold span
    expect([...host.querySelectorAll("mark.hit")].map((m) => m.textContent).join("")).toBe("café");
    expect(host.querySelectorAll("p script, p img")).toHaveLength(0);
    expect(host.querySelector("p")!.innerHTML).toContain("&lt;b&gt;nope&lt;/b&gt;");
  });
});

describe("chrome", () => {
  const noop = () => {};
  const bar = { hidden: false, page: 3, pages: 10, view: "reflow" as const, prefs: DEFAULT_PREFS, sidebar: false, findOpen: false, appearanceOpen: false, moreOpen: false, canReflow: true, onPage: noop, onSidebar: noop, onFind: noop, onAppearance: noop, onMore: noop, onView: noop, onSizeStep: noop, onHdr: noop, pageInput: { current: null }, stepTo: (d: 1 | -1) => stepPage(3, d, 10, "vertical", "none") };

  it("the toolbar is a labelled toolbar of labelled buttons with the three glass layers", async () => {
    await act(async () => { render(<Bar {...bar} />, host); });
    const toolbar = host.querySelector("[role=toolbar]")!;
    expect(toolbar.getAttribute("aria-label")).toBe("Reader controls");
    expect(["lg-filter", "lg-overlay", "lg-specular"].every((c) => toolbar.querySelector(`.${c}`))).toBe(true);
    for (const b of toolbar.querySelectorAll("button")) expect(b.getAttribute("aria-label")).toBeTruthy();
    expect(toolbar.querySelector("[aria-label='Reading view']")?.getAttribute("aria-pressed")).toBe("true");
    // What opens a menu or a panel says so, and whether it is open; it is no on/off button.
    expect(["Appearance", "More"].map((l) => toolbar.querySelector(`[aria-label='${l}']`)).map((b) => [b?.getAttribute("aria-haspopup"), b?.getAttribute("aria-expanded"), b?.getAttribute("aria-pressed")]))
      .toEqual([["dialog", "false", null], ["menu", "false", null]]);
    expect(toolbar.querySelector("[aria-label='Smaller text size']")).toBeTruthy(); // reflow: text size, not zoom
    expect(toolbar.querySelector("input")?.getAttribute("aria-label")).toBe("Page, of 10");
  });

  it("page controls go to the neighbours and the first/last page disables them", async () => {
    const onPage = vi.fn();
    await act(async () => { render(<Bar {...bar} page={1} stepTo={(d) => stepPage(1, d, 10, "vertical", "none")} onPage={onPage} />, host); });
    expect((host.querySelector("[aria-label='Previous page']") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { (host.querySelector("[aria-label='Next page']") as HTMLButtonElement).click(); });
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it("appearance exposes modes as a radiogroup and reports changes", async () => {
    const onChange = vi.fn();
    await act(async () => { render(<Appearance prefs={{ ...DEFAULT_PREFS, mode: "dark" }} view="reflow" spreadsAllowed onChange={onChange} onRotate={noop} onClose={noop} />, host); });
    const group = host.querySelector("[role=radiogroup][aria-label='Reading mode']")!;
    expect([...group.querySelectorAll("[role=radio]")].map((r) => [r.textContent.replace("Aa", ""), r.getAttribute("aria-checked")])).toEqual([["Auto", "false"], ["Light", "false"], ["Dark", "true"], ["Sepia", "false"]]);
    await act(async () => { ([...group.querySelectorAll("button")].find((b) => b.textContent.includes("Sepia")) as HTMLButtonElement).click(); });
    expect(onChange).toHaveBeenCalledWith({ mode: "sepia" });
    await act(async () => { (host.querySelector("[aria-label='Larger text']") as HTMLButtonElement).click(); });
    const patch = onChange.mock.calls.at(-1)![0] as (p: typeof DEFAULT_PREFS) => unknown;
    expect(patch(DEFAULT_PREFS)).toEqual({ fontPx: 21 });
    // Extra contrast is the kit's switch, and the Auto swatch carries a light and a dark ink so its letters read on both halves.
    expect(host.querySelector("button.mini-switch[role=switch][aria-label='Extra contrast']")).toBeTruthy();
    expect(host.querySelector(".mode.auto .swatch .aa")).toBeTruthy();
  });

  it("Contents opens at the chapter that is on the page and follows it, and stays put while the row is in sight", async () => {
    const outline = Array.from({ length: 50 }, (_, i) => ({ title: `Chapter ${i + 1}`, page: i * 20 + 1, level: 1, source: "pdf" as const }));
    // Rows of 20 px in a box of 200, as a layout would have them.
    const place = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const box = host.querySelector(".side-body"), n = [...host.querySelectorAll(".outline button")].indexOf(this);
      return n < 0 ? new DOMRect(0, 0, 280, 200) : new DOMRect(0, n * 20 - (box?.scrollTop ?? 0), 280, 20);
    });
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
    const show = async (chapter: number, tab: "outline" | "results" = "outline") => { await act(async () => { render(<Sidebar tab={tab} onTab={noop} outline={outline} chapter={outline[chapter]} hits={[]} totalHits={0} query="x" textReady progress="" onPage={noop} onHit={noop} onClose={noop} />, host); }); return host.querySelector(".side-body")?.scrollTop; };
    expect(await show(25)).toBe(410);
    expect(await show(26)).toBe(410);
    expect(await show(31)).toBe(446);
    await show(31, "results");
    expect(await show(0)).toBeLessThanOrEqual(0);
    place.mockRestore(); height.mockRestore();
  });
  it("gives the keyboard to the chapter on the page when Contents was opened with a key, and leaves it with a pointer", async () => {
    const outline = [1, 2, 3].map((n) => ({ title: `Chapter ${n}`, page: n, level: 1, source: "pdf" as const }));
    const button = document.body.appendChild(document.createElement("button"));
    button.setAttribute("aria-label", "Contents and search results");
    const matches = vi.spyOn(button, "matches");
    for (const key of [true, false]) {
      matches.mockReturnValue(key);
      button.focus();
      await act(async () => { render(<Sidebar tab="outline" onTab={noop} outline={outline} chapter={outline[1]} hits={[]} totalHits={0} query="" textReady progress="" onPage={noop} onHit={noop} onClose={noop} />, host); });
      expect(document.activeElement?.textContent).toBe(key ? "Chapter 22" : "");
      await act(async () => { render(null, host); });
    }
    button.remove();
  });
  it("the sidebar lists contents with the current chapter marked, and search results with their pages", async () => {
    const onPage = vi.fn(), onHit = vi.fn();
    const outline = [{ title: "One", page: 1, level: 1, source: "pdf" as const }, { title: "Two", page: 4, level: 2, source: "pdf" as const }];
    await act(async () => { render(<Sidebar tab="outline" onTab={noop} outline={outline} chapter={outline[1]} hits={[]} totalHits={0} query="" textReady progress="" onPage={onPage} onHit={onHit} onClose={noop} />, host); });
    expect(host.querySelector("[aria-current=location]")?.textContent).toContain("Two");
    await act(async () => { (host.querySelectorAll(".outline button")[1] as HTMLButtonElement).click(); });
    expect(onPage).toHaveBeenCalledWith(4);
    const hit = { page: 2, label: "ii", blockId: "b", blockType: "paragraph" as const, snippet: "…found it…", index: 0 };
    await act(async () => { render(<Sidebar tab="results" onTab={noop} outline={[]} chapter={null} hits={[hit]} totalHits={5} query="found" textReady progress="" onPage={onPage} onHit={onHit} onClose={noop} />, host); });
    expect(host.querySelector(".results .pg")?.textContent).toBe("p. ii");
    expect(host.querySelector(".results .more")?.textContent).toContain("first 1 of 5");
    await act(async () => { (host.querySelector(".results button") as HTMLButtonElement).click(); });
    expect(onHit).toHaveBeenCalledWith(hit);
  });

  it("the empty Results tab names the find key and offers a Find in PDF button", async () => {
    const onFind = vi.fn();
    await act(async () => { render(<Sidebar tab="results" onTab={noop} outline={[]} chapter={null} hits={[]} totalHits={0} query="" textReady progress="" onPage={noop} onHit={noop} onClose={noop} onFind={onFind} />, host); });
    const body = host.querySelector(".side-body");
    expect(body?.textContent).toMatch(/^Search the PDF with Find in PDF \((Ctrl\+F|⌘F)\)\./);
    const button = [...(body?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Find in PDF");
    if (!button) throw new Error("Expected a Find in PDF button");
    await act(async () => { button.click(); });
    expect(onFind).toHaveBeenCalledTimes(1);
  });

  it("the results list takes page hits, rows by position, with a lower-bound count", async () => {
    const onHit = vi.fn();
    // Two hits alike in every field still make two rows.
    const hits = [{ page: 3, ordinal: 0, snippet: "…a needle…", label: "3" }, { page: 3, ordinal: 0, snippet: "…a needle…", label: "3" }];
    await act(async () => { render(<Sidebar tab="results" onTab={noop} outline={[]} chapter={null} hits={hits} totalHits={500} atLeast query="needle" textReady progress="" onPage={noop} onHit={onHit} onClose={noop} />, host); });
    expect(host.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("Results (500+)");
    expect([...host.querySelectorAll(".results .pg")].map((e) => e.textContent)).toEqual(["p. 3", "p. 3"]);
    expect(host.querySelector(".results .more")?.textContent).toBe("Showing the first 2.");
    await act(async () => { (host.querySelectorAll(".results button")[1] as HTMLButtonElement).click(); });
    expect(onHit).toHaveBeenCalledWith(hits[1]);
    await act(async () => { render(<Sidebar tab="results" onTab={noop} outline={[]} chapter={null} hits={hits} totalHits={2} query="needle" textReady progress="" onPage={noop} onHit={onHit} onClose={noop} />, host); });
    expect(host.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("Results (2)");
    expect(host.querySelector(".results .more")).toBeNull();
  });

  it("the results list says how far a search still running has got, under the hits so far or alone", async () => {
    const hits = [{ page: 1, ordinal: 0, snippet: "…a needle…", label: "1" }];
    const at = (h: typeof hits) => act(async () => {
      render(<Sidebar tab="results" onTab={noop} outline={[]} chapter={null} hits={h} totalHits={h.length} query="needle" textReady progress="" searching="Searching 2 of 5 pages" onPage={noop} onHit={noop} onClose={noop} />, host);
    });
    await at(hits);
    expect(host.querySelectorAll(".results li button")).toHaveLength(1);
    expect(host.querySelector(".results .more")?.textContent).toBe("Searching 2 of 5 pages");
    await at([]);
    expect(host.querySelector(".side-body")?.textContent).toBe("Searching 2 of 5 pages");
  });

  it("the Pages tab appears only with its panel, between Contents and Results, and shows that panel", async () => {
    const onTab = vi.fn();
    const outline = [{ title: "One", page: 1, level: 1, source: "pdf" as const }];
    const at = (tab: "outline" | "pages" | "results", panel?: ComponentChildren, query = "q") => act(async () => {
      render(<Sidebar tab={tab} onTab={onTab} outline={outline} chapter={null} hits={[]} totalHits={0} query={query} textReady progress="" onPage={noop} onHit={noop} onClose={noop} pagesPanel={panel} />, host);
    });
    const tabs = () => [...host.querySelectorAll("[role=tab]")].map((t) => t.textContent);
    await at("outline");
    // A query with no hits gives no count: "Results", never "Results (0)".
    expect(tabs()).toEqual(["Contents", "Results"]);
    // With no query Results is offered only while it is the open tab.
    await at("outline", undefined, "");
    expect(tabs()).toEqual(["Contents"]);
    await at("results", undefined, "");
    expect(tabs()).toEqual(["Contents", "Results"]);
    // Without its panel the tab cannot show, so "pages" shows Contents.
    await at("pages");
    expect(host.querySelector(".outline")?.textContent).toContain("One");
    const panel = <div class="pages-slot">thumbnails</div>;
    await at("outline", panel);
    expect(tabs()).toEqual(["Contents", "Pages", "Results"]);
    expect(host.querySelector(".pages-slot")).toBeNull();
    await act(async () => { (host.querySelectorAll("[role=tab]")[1] as HTMLButtonElement).click(); });
    expect(onTab).toHaveBeenCalledWith("pages");
    await at("pages", panel);
    expect(host.querySelector("[role=tab][aria-selected=true]")?.textContent).toBe("Pages");
    expect(host.querySelector(".side-body .pages-slot")?.textContent).toBe("thumbnails");
    expect(host.querySelector(".outline")).toBeNull();
  });
});
