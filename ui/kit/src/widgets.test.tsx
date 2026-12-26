// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { render } from "preact";
import { Icon } from "./components";
import { ADD_WAIT_MS, RedactedBody, Ring, Said, WidgetBody, WidgetCard, WidgetDetail, WidgetStateLine, nowIndex, presetVars, splitFor, widgetThemeAttrs, type WgData, type WgPreset } from "./widgets";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const PRESET: WgPreset = { id: "glass", tokens: { light: { "--wg-fill": "white", "--wg-ink": "black", "not-a-token": "x" }, dark: { "--wg-fill": "black", "--wg-ink": "white" } } };
const list: WgData = { kind: "list", items: [{ title: "One", subtitle: "a" }, { title: "Two", tint: "ok" }, { title: "Three" }] };

describe("widget theme", () => {
  it("writes a preset's tokens as light and dark custom properties, and nothing else", () => {
    expect(presetVars(PRESET)).toEqual({ "--wgl-fill": "white", "--wgl-ink": "black", "--wgd-fill": "black", "--wgd-ink": "white" });
    expect(presetVars(null)).toEqual({});
  });

  it("auto follows the page; light and dark pin one card with the kit's own scheme class", () => {
    expect(widgetThemeAttrs({ mode: "auto" }, PRESET)).toMatchObject({ class: "", "data-wmode": "auto", "data-wpreset": "glass" });
    expect(widgetThemeAttrs({ mode: "dark" }, PRESET)).toMatchObject({ class: "dark", "data-wmode": "dark" });
    expect(widgetThemeAttrs({ mode: "light" }, PRESET)).toMatchObject({ class: "mini light", "data-wmode": "light" });
    expect(widgetThemeAttrs({ mode: "sideways" as never, tint: "plaid" }, PRESET)).toMatchObject({ "data-wmode": "auto" });
    expect(widgetThemeAttrs({ mode: "sideways" as never, tint: "plaid" }, PRESET)["data-wtint"]).toBeUndefined();
    expect(widgetThemeAttrs({ tint: "accent" }, PRESET)["data-wtint"]).toBe("accent");
  });

  it("draws a pinned card with its attributes, its class and the preset inline", () => {
    render(<WidgetCard size="m" title="Runs" data={list} style={{ mode: "dark", tint: "ok" }} preset={PRESET} />, root);
    const card = root.querySelector<HTMLElement>(".wg")!;
    expect(card.dataset.wpreset).toBe("glass");
    expect(card.dataset.wmode).toBe("dark");
    expect(card.dataset.wtint).toBe("ok");
    expect(card.classList.contains("dark")).toBe(true);
    expect(card.style.getPropertyValue("--wgd-fill")).toBe("black");
    expect(card.style.getPropertyValue("--wgl-ink")).toBe("black");
  });
});

describe("the split layout", () => {
  it("splits lists, timelines, tables, charts and progress at m, l and xl, never at s or when turned off", () => {
    expect(splitFor(list, "m")).toBe(true);
    expect(splitFor(list, "xl")).toBe(true);
    expect(splitFor(list, "s")).toBe(false);
    expect(splitFor(list, "l", { split: false })).toBe(false);
    expect(splitFor({ kind: "metric", value: 3 }, "l")).toBe(false);
    expect(splitFor({ kind: "list", items: [] }, "m")).toBe(false);
    expect(splitFor({ kind: "progress", progress: { value: 1, max: 4 } }, "m")).toBe(true);
    expect(splitFor({ kind: "chart", series: [{ name: "x", points: [[1, 1]] }] }, "m")).toBe(false);
  });

  it("puts the count and the date on the glass pane and the rows on the solid pane", () => {
    render(<WidgetCard size="m" title="Runs" data={list} preset={PRESET} now={new Date(2026, 10, 20, 9).getTime()} />, root);
    expect(root.querySelector(".wg")!.getAttribute("data-split")).toBe("1");
    const glass = root.querySelector(".wg-glass")!;
    expect(glass.querySelector(".wg-chip")!.textContent).toContain("Runs");
    expect(glass.querySelector(".wv-value")!.textContent).toBe("3");
    expect(glass.querySelector(".wv-date .wv-accent")!.textContent).toBe("20");
    const solid = root.querySelector(".wg-solid")!;
    expect([...solid.querySelectorAll(".wv-title")].map((t) => t.textContent)).toEqual(["One", "Two", "Three"]); // two-line rows: three fit at m
  });

  it("is one glass slab with a pill header at s", () => {
    render(<WidgetCard size="s" title="Runs" data={list} preset={PRESET} />, root);
    expect(root.querySelector(".wg-solid")).toBeNull();
    expect(root.querySelector(".wg-one .wg-chip")).not.toBeNull();
    expect(root.querySelector(".wv-s .wv-value")!.textContent).toBe("3");
  });

  it("lets a caller's body win over data (loading, errors, built-ins)", () => {
    render(<WidgetCard size="l" title="Runs" data={list} body={<p class="mine">Loading</p>} />, root);
    expect(root.querySelector(".mine")).not.toBeNull();
    expect(root.querySelector(".wg")!.hasAttribute("data-split")).toBe(false);
  });
});

describe("a large card", () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Task ${i}`, subtitle: "Due today" }));
  const at = (data: WgData, size: "m" | "l" | "xl" = "l", act = {}) => { render(null, root); render(<WidgetCard size={size} title="Tasks" data={data} act={act} now={new Date(2026, 10, 20, 9).getTime()} />, root); };
  const titles = () => [...root.querySelectorAll(".wg-solid .wv-title")].map((t) => t.textContent);
  const form = () => root.querySelector(".wg-solid [data-rows]")?.getAttribute("data-rows");

  it("has its summary across the top, with one thing at the end of the line; medium and extra large keep it at the side", () => {
    at({ kind: "timeline", items: [{ title: "Review", time: new Date(2026, 10, 20, 16).getTime() }] });
    expect(root.querySelector(".wg")?.getAttribute("data-wlay")).toBe("top");
    expect(root.querySelector(".wv-sum-meta")?.children).toHaveLength(1);
    expect(root.querySelector(".wv-sum-meta")?.textContent).toContain("Next");
    at({ kind: "list", items: items(2) });
    expect(root.querySelector(".wv-sum-meta")?.textContent).toContain("20");
    for (const size of ["m", "xl"] as const) { at({ kind: "list", items: items(2) }, size); expect(root.querySelector(".wg")?.getAttribute("data-wlay")).toBe("side"); }
  });

  it("keeps its tools off the rows beside the summary: they lay on the first row's words and its More", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "widgets.css"), "utf8");
    expect(css).toMatch(/\[data-wlay="side"\] > \.wg-tools \{[^}]*inset-inline-end: calc\(100% - var\(--wg-glass-w, 42%\)/);
  });

  it("gives few rows two lines and many rows one, up to seven", () => {
    at({ kind: "list", items: items(3) });
    expect([titles().length, form()]).toEqual([3, "two"]);
    at({ kind: "list", items: items(7) });
    expect([titles().length, form()]).toEqual([7, "line"]);
    at({ kind: "list", items: items(9) });
    expect([titles().length, root.querySelector(".wv-more")?.textContent]).toEqual([6, "+3 more"]);
    at({ kind: "list", items: items(4) });
    expect(form()).toBe("two");
    at({ kind: "list", items: [{ title: "A long title that needs the whole of a second line to be read", subtitle: "Due today" }, ...items(1)] });
    expect([...root.querySelectorAll(".wg-solid .wv-li")].map((li) => li.hasAttribute("data-wrap"))).toEqual([true, false]);
  });

  it("counts what is left out at the end of the footer line, and does not take a measure for a count", () => {
    at({ kind: "list", items: items(9), footer: { text: "Open Board" } });
    expect(root.querySelector(".wv-more")).toBeNull();
    expect(root.querySelector(".wv-foot-n")?.textContent).toBe(`+${9 - titles().length} more`);
    at({ kind: "list", value: 25, subtitle: "min left", items: items(2), footer: { text: "Open Capital" } });
    expect(root.querySelector(".wv-foot-n")).toBeNull();
  });

  it("draws a ring large under its count, or small beside the rows that are left", () => {
    at({ kind: "progress", progress: { value: 13, max: 25, label: "12 min left" } });
    expect(root.querySelectorAll("[role=progressbar]")).toHaveLength(1);
    expect(root.querySelector(".wg-glass")?.textContent).toContain("13of 25");
    at({ kind: "progress", progress: { value: 3, max: 5 }, items: [{ title: "Lee" }] });
    expect(root.querySelector(".wg-glass [role=progressbar]")).not.toBeNull();
    expect(titles()).toEqual(["Lee"]);
  });

  it("a card with one row's room shows what is on now, not the first thing of the day", () => {
    const act = { run: () => true };
    at({ kind: "timeline", items: [9, 12, 15].map((h) => ({ title: `At ${h}`, time: new Date(2026, 10, 20, h).getTime() - 60 * 60_000 * 2 })), add: { id: "e.add.v1", label: "Add", field: "text" }, actions: [{ id: "e.join.v1", label: "Join" }] }, "m", act);
    expect(titles()).toEqual(["At 12"]);
  });
});

describe("rows whose title comes first", () => {
  const draw = (data: WgData, size: "m" | "l" = "m", act = {}) => { render(null, root); render(<WidgetCard size={size} title="W" data={data} act={act} />, root); return root.querySelector<HTMLElement>(".wg-solid") as HTMLElement; };
  const run = { title: "Book the train to Vienna", subtitle: "22 min", badge: "Needs you", time: Date.now() - 3 * 3_600_000 };

  it("puts a badge and a time that would cut a title on the second line, for every row of the list alike", () => {
    const pane = draw({ kind: "list", items: [run, { title: "Read", badge: "Done" }] });
    expect(pane.querySelector("[data-under]")).not.toBeNull();
    expect(pane.querySelector(".wv-badge")).toBeNull();
    expect([...pane.querySelectorAll(".wv-under")].map((u) => [...u.children].map((c) => c.textContent))).toEqual([["Needs you", "22 min", "3 h ago"], ["Done"]]);
    expect(draw({ kind: "list", items: [{ title: "Read", badge: "Done" }] }).querySelector(".wv-row > .wv-badge")?.textContent).toBe("Done");
    render(<WidgetBody rows={4} data={{ kind: "list", items: [run] }} />, root);
    expect(root.querySelector(".wv-under .wv-mark")?.textContent).toBe("Needs you");
  });

  it("keeps a row's button a button of its own there", () => {
    const pressed = vi.fn(() => true);
    const pane = draw({ kind: "list", items: [{ title: "A short paper about sleep", subtitle: "Finished", action: { id: "r.off.v1", label: "Take off" } }] }, "m", { run: pressed, open: () => {} });
    const button = pane.querySelector<HTMLButtonElement>(".wv-li[data-btn] > button.wv-act");
    button?.click();
    expect(pressed).toHaveBeenCalledOnce();
  });

  it("marks a row that has no icon with a point, not with the ring of a tick box", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "widgets.css"), "utf8");
    expect(css).not.toMatch(/\.wv-bullet[^{]*\{[^}]*inset 0 0 0/);
    expect(draw({ kind: "list", items: [{ title: "On track", tint: "ok" }] }).querySelector(".wv-bullet")?.innerHTML).toBe("");
  });

  it("ends a timeline's second line in its own box, so it is cut with an ellipsis", () => {
    render(<WidgetBody data={{ kind: "timeline", items: [{ title: "Team weekly", subtitle: "Meeting", time: 0 }] }} now={0} />, root);
    expect(root.querySelector(".wv-when > .wv-when-t")?.textContent).toMatch(/ · Meeting$/);
  });
});

describe("the figure of a widget", () => {
  const settings: WgData = { kind: "list", value: "", subtitle: "Your settings", items: [{ title: "Talk to", subtitle: "Your main agent" }, { title: "Language", subtitle: "Automatic" }] };

  it("is left out where the app sends an empty value, and the subtitle stands in its place", () => {
    for (const size of ["m", "l"] as const) {
      render(<WidgetCard size={size} title="Voice" data={settings} />, root);
      expect(root.querySelector(".wv-value")).toBeNull();
      expect(root.querySelector(".wg-glass .wv-headline")?.textContent).toBe("Your settings");
      expect(root.querySelector(".wg-glass .wv-label")).toBeNull();
    }
    render(<WidgetCard size="s" title="Voice" data={settings} />, root);
    expect(root.querySelector(".wv-say")?.textContent).toBe("Talk toYour main agent");
    expect(root.querySelector(".wv-value")).toBeNull();
  });

  it("stands over a chart in the sidebar too", () => {
    const series = [{ name: "Hours", points: [["Mon", 3], ["Tue", 7]] as [string, number][] }];
    render(<WidgetBody rows={4} data={{ kind: "chart", unit: "h", series }} />, root);
    expect(root.querySelector(".wv-mrow")?.textContent).toBe("7h");
    render(<WidgetBody rows={4} data={{ kind: "chart", value: 15, series }} />, root);
    expect(root.querySelector(".wv-value")?.textContent).toBe("15");
    render(<WidgetBody data={{ kind: "chart", series }} slots={{ chart: () => <i>own</i> }} />, root);
    expect(root.querySelector(".wv-value")).toBeNull();
  });

  it("keeps the count of what is left out beside the footer's button, not in its name", () => {
    const items = Array.from({ length: 9 }, (_, i) => ({ title: `Row ${i}` }));
    render(<WidgetCard size="l" title="W" data={{ kind: "list", items, footer: { text: "Open Board", open: { app: "b" } } }} act={{ open: () => {} }} />, root);
    expect(root.querySelector("button.wv-foot")?.textContent).toBe("Open Board");
    expect(root.querySelector(".wv-foot-line > .wv-foot-n")?.textContent).toMatch(/^\+\d more$/);
  });
});

describe("rich slots and hidden rows", () => {
  it("keeps a markdown widget in one pane when the caller has a rich Markdown reader", () => {
    const md: WgData = { kind: "markdown", markdown: "# Plan\n\n- [Doc](https://example.com)\n- Two" };
    render(<WidgetCard size="l" title="Notes" data={md} slots={{ markdown: (src) => <a class="rich-link" href="https://example.com">{src.length}</a> }} />, root);
    expect(root.querySelector(".wg")!.hasAttribute("data-split")).toBe(false);
    expect(root.querySelector(".rich-link")).not.toBeNull();
    render(<WidgetCard size="l" title="Notes" data={md} />, root);
    expect(root.querySelector(".wg")!.getAttribute("data-split")).toBe("1");
  });

  it("counts the rows a card has no room for instead of dropping them silently", () => {
    const many: WgData = { kind: "list", items: Array.from({ length: 9 }, (_, i) => ({ title: `Row ${i}` })) };
    render(<WidgetCard size="m" title="Rows" data={many} />, root);
    expect(root.querySelectorAll(".wg-solid .wv-title")).toHaveLength(3);
    expect(root.querySelector(".wv-more")!.textContent).toBe("+6 more");
    render(<WidgetCard size="m" title="Rows" data={{ ...many, value: 40 }} />, root);
    expect(root.querySelector(".wv-more")?.textContent).toBe("+37 more");
    render(<WidgetBody data={{ kind: "table", columns: ["A"], rows: [[1], [2], [3], [4]] }} size="m" />, root);
    expect(root.querySelector(".wv-more")!.textContent).toBe("+1 more");
  });
});

describe("bodies", () => {
  it("draws progress as a ring that keeps the progressbar role and values", () => {
    render(<Ring value={30} max={120} label="Quota" />, root);
    const r = root.querySelector('[role="progressbar"]')!;
    expect([r.getAttribute("aria-valuenow"), r.getAttribute("aria-valuemax"), r.getAttribute("aria-label")]).toEqual(["30", "120", "Quota"]);
    expect(r.textContent).toBe("25%");
  });

  it("says a ring's words once, and lists what is left beside it when the app names it", () => {
    render(<WidgetCard size="m" title="Delivered today" data={{ kind: "progress", progress: { value: 3, max: 5, label: "Two before noon" } }} />, root);
    expect(root.textContent?.split("Two before noon")).toHaveLength(2);
    expect(root.querySelector(".wg-solid")?.textContent).toContain("2 left");
    render(<WidgetCard size="m" title="Delivered today" data={{ kind: "progress", progress: { value: 3, max: 5 }, items: [{ title: "Lee Wong" }, { title: "Sara Holm" }] }} />, root);
    expect(root.querySelector(".wg-glass")?.textContent).toContain("3 of 5");
    expect(root.querySelector(".wg-solid")?.textContent).toMatch(/Lee Wong.*Sara Holm/);
  });

  it("lists what a ring counts under it in one pane, with its tick boxes", () => {
    const run = vi.fn(() => true);
    render(<WidgetBody rows={4} data={{ kind: "progress", progress: { value: 1, max: 2, label: "1 left today" }, items: [{ title: "Walk", action: { id: "x.tick.v1", label: "Tick", icon: "check" } }] }} act={{ run }} />, root);
    expect(root.querySelector('[role="progressbar"]')).not.toBeNull();
    (root.querySelector("button.wv-tick") as HTMLButtonElement).click();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ id: "x.tick.v1" }));
  });

  it("counts the rows left out from a list's count, never from a figure of another kind", () => {
    const items = [{ title: "Trip to Goa" }, { title: "Office closed" }];
    const more = (data: Partial<WgData>) => { render(<WidgetCard size="m" title="W" data={{ kind: "list", items, ...data }} />, root); return root.querySelector(".wv-more")?.textContent; };
    expect(more({ value: 9 })).toBe("+7 more");
    expect(more({ value: 12, unit: "days", subtitle: "days to go" })).toBeUndefined();
    expect(more({ kind: "timeline", value: 25, subtitle: "min to go" })).toBeUndefined();
    render(<WidgetCard size="s" title="W" data={{ kind: "list", items, value: 12, unit: "days", subtitle: "days until the trip to Goa" }} />, root);
    expect(root.querySelector(".wv-mrow")?.textContent).toBe("12days");
    render(<WidgetCard size="s" title="W" data={{ kind: "list", items, value: "Today", unit: "days", subtitle: "Fri 8 Jan" }} />, root);
    expect(root.querySelector(".wv-mrow")?.textContent).toBe("TodayFri 8 Jan");
  });

  it("keeps what is left readable: beside the ring when a small card has a button, and never said twice", () => {
    const data: WgData = { kind: "progress", progress: { value: 13, max: 25, label: "12 min left" }, actions: [{ id: "x.pause.v1", label: "Pause" }] };
    render(<WidgetCard size="s" title="Timer" data={data} act={{ run: () => true }} />, root);
    expect(root.querySelector(".wv-progress .wv-ptext")?.textContent).toBe("12 min left");
    expect(root.querySelector(".wv-acts button")?.textContent).toBe("Pause");
    render(<WidgetCard size="m" title="Timer" data={data} />, root);
    expect(root.querySelector(".wg-solid")?.textContent).toContain("13 of 25");
    expect(root.textContent?.split("left")).toHaveLength(2);
  });

  it("says a chart's caption once", () => {
    const points = [["Mon", 3], ["Tue", 7]] as [string, number][];
    render(<WidgetCard size="m" title="This week" data={{ kind: "chart", caption: "Best on Tuesday", series: [{ name: "Best on Tuesday", points }] }} />, root);
    expect(root.textContent?.split("Best on Tuesday")).toHaveLength(2);
    render(<WidgetCard size="m" title="This week" data={{ kind: "chart", caption: "Best on Tuesday", series: [{ name: "Orders", points }] }} />, root);
    expect(root.textContent).toMatch(/Orders.*Best on Tuesday/);
  });

  it("shows the figure an app gives for a chart, and the newest point without one", () => {
    const series = [{ name: "", points: [["Mon", 3], ["Tue", 7], ["Wed", 5]] as [string, number][] }];
    for (const size of ["s", "m"] as const) {
      render(<WidgetCard size={size} title="This week" data={{ kind: "chart", chart: "bar", value: 15, series }} />, root);
      expect([root.querySelector(".wv-value")?.textContent, root.textContent?.includes("since")]).toEqual(["15", false]);
      render(<WidgetCard size={size} title="Weight" data={{ kind: "chart", series }} />, root);
      expect(root.querySelector(".wv-value")?.textContent).toBe("5");
    }
  });

  it("marks the item that is now (the next one to come) in a timeline", () => {
    const now = 1_000_000_000;
    expect(nowIndex([{ title: "past", time: now - 3_600_000 }, { title: "next", time: now + 600_000 }, { title: "later", time: now + 7_200_000 }], now)).toBe(1);
    expect(nowIndex([{ title: "past", time: now - 3_600_000 }, { title: "older", time: now - 7_200_000 }], now)).toBe(0);
    expect(nowIndex([{ title: "no time" }], now)).toBe(-1);
    render(<WidgetBody data={{ kind: "timeline", items: [{ title: "past", time: now - 3_600_000 }, { title: "next", time: now + 600_000 }] }} now={now} />, root);
    expect(root.querySelector('[data-now="1"]')!.textContent).toContain("next");
  });

  it("only makes rows and buttons interactive when it is given the functions", () => {
    const open = vi.fn(), run = vi.fn();
    const d: WgData = { kind: "list", items: [{ title: "Doc", open: { app: "a" }, action: { id: "x", label: "Done" } }] };
    render(<WidgetBody data={d} />, root);
    expect(root.querySelectorAll("button")).toHaveLength(0);
    render(<WidgetBody data={d} act={{ open, run }} />, root);
    root.querySelector<HTMLButtonElement>("button.wv-row")!.click();
    root.querySelector<HTMLButtonElement>("button.wv-act")!.click();
    expect(open).toHaveBeenCalledWith({ app: "a" });
    expect(run).toHaveBeenCalledWith({ id: "x", label: "Done" });
  });

  it("never puts widget text into the DOM as markup", () => {
    render(<WidgetBody data={{ kind: "list", items: [{ title: "<img src=x onerror=alert(1)>" }] }} />, root);
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("<img");
  });

  it("draws a redacted widget as lines and bars with the reason", () => {
    render(<RedactedBody lines={[{ text: "Standup" }, {}, {}]} note="3 items, hidden while presenting" />, root);
    expect(root.querySelectorAll(".wv-rd-bar")).toHaveLength(2);
    expect(root.textContent).toContain("Standup");
    expect(root.textContent).toContain("hidden while presenting");
  });
});

describe("a bot's face on a row", () => {
  const draw = (d: WgData) => { render(<WidgetBody data={d} size="m" now={0} />, root); };
  const faced = (avatar: { seed: string; hue?: number; glyph?: string }): WgData => ({ kind: "list", items: [{ title: "Ada", icon: "cal", avatar }] });

  it("draws the avatar in place of the icon on a list row", () => {
    draw(faced({ seed: "ada", hue: 120 }));
    expect(root.querySelectorAll(".mini-bot")).toHaveLength(1);
    expect(root.querySelector(".wv-ic svg:not(.mini-bot-ring)")).toBeNull();
    expect(root.querySelector(".wv-bullet")).toBeNull();
  });

  it("draws a row without an avatar as before", () => {
    draw(list);
    expect(root.querySelector(".mini-bot")).toBeNull();
    expect(root.querySelectorAll(".wv-bullet").length).toBeGreaterThan(0);
  });

  it("draws the avatar on a timeline row", () => {
    draw({ kind: "timeline", items: [{ title: "Ada", time: 0, avatar: { seed: "ada" } }] });
    expect(root.querySelectorAll(".mini-bot").length).toBeGreaterThan(0);
  });

  it("draws the avatar on the first row of a small split card", () => {
    render(<WidgetBody data={faced({ seed: "ada" })} size="s" now={0} />, root);
    expect(root.querySelectorAll(".mini-bot")).toHaveLength(1);
  });

  it("falls back to the icon when the seed is empty", () => {
    draw(faced({ seed: "" }));
    expect(root.querySelector(".mini-bot")).toBeNull();
    expect(root.querySelector(".wv-ic svg")).not.toBeNull();
  });

  it("hides the avatar from assistive technology", () => {
    draw(faced({ seed: "ada" }));
    expect(root.querySelector(".mini-bot")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector(".mini-bot")?.getAttribute("aria-label")).toBeNull();
  });
});

// Settings > Text size reaches widget text only through --text-scale: every size is a --fs-* token or calc(Npx * var(--text-scale)).
describe("widget text follows the text size setting", () => {
  it("has no bare px font size in widgets.css", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "widgets.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const fixed: string[] = [];
    for (const m of css.matchAll(/(?<![-\w])(font(?:-size)?)\s*:\s*([^;{}]+)/g)) {
      const bare = m[2].replace(/calc\([^)]*var\(--text-scale(?:,\s*1)?\)\)/g, "");
      if (/(^|[\s,/(])\d+(\.\d+)?px/.test(bare)) fixed.push(`${m[1]}: ${m[2].trim()}`);
    }
    expect(fixed).toEqual([]);
  });
});

describe("an empty list", () => {
  it("an empty card has a tick only when the app says so: its own icon, else its glance's, else the words alone", () => {
    const icon = (d: Partial<WgData>) => { render(<WidgetBody data={{ kind: "empty", ...d }} size="m" />, root); return root.querySelector(".wv-empty-ic")?.innerHTML ?? null; };
    const drawn = (name: string) => { render(<Icon name={name} size={14} />, root); return root.innerHTML; };
    expect(icon({ empty: { text: "Connect an account in Mini to see this.", icon: "user" } })).toBe(drawn("user"));
    expect(icon({ empty: { text: "Nothing due." }, glance: { icon: "check" } })).toBe(drawn("check"));
    expect(icon({ empty: { text: "No chores yet.", icon: "list" }, glance: { icon: "check" } })).toBe(drawn("list"));
    expect(icon({ empty: { text: "No sessions yet.", icon: "no-such-icon" } })).toBeNull();
  });

  it("keeps its action at every size, so the widget offers its next step", () => {
    const run = vi.fn();
    const d: WgData = { kind: "list", items: [], empty: { text: "Nothing due today.", action: { id: "t.add.v1", label: "Add a task" } } };
    for (const size of ["s", "m", "l"] as const) {
      render(<WidgetBody data={d} size={size} act={{ run }} />, root);
      expect(root.textContent).toContain("Nothing due today.");
      const b = root.querySelector<HTMLButtonElement>(".wv-act");
      expect(b?.textContent).toBe("Add a task");
      render(null, root);
    }
  });
});

describe("doing things in place", () => {
  const list: WgData = { kind: "list", items: [{ id: "a", title: "Send the invoice", icon: "check", action: { id: "t.done.v1", label: "Done", icon: "check", input: { id: "a" }, done: "Marked done", undo: { id: "t.open.v1" } } }] };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("draws an item's check action as a tick box named after the row, and runs it with its undo", () => {
    const run = vi.fn(async () => true);
    render(<WidgetBody data={list} act={{ run }} />, root);
    const b = root.querySelector<HTMLButtonElement>("button.wv-tick") as HTMLButtonElement;
    expect(b.getAttribute("aria-label")).toBe("Done: Send the invoice");
    expect(root.querySelector(".wv-act")).toBeNull();
    b.click();
    expect(run).toHaveBeenCalledWith(list.items?.[0]?.action);
  });

  it("draws at most three buttons for the widget, one in the small form, and words only in a preview", () => {
    const d: WgData = { kind: "metric", value: "12 min", actions: [1, 2, 3, 4].map((n) => ({ id: `f.${n}.v1`, label: `Go ${n}` })) };
    render(<WidgetBody data={d} act={{ run: () => true }} />, root);
    expect([...root.querySelectorAll("button.wv-act")].map((b) => b.textContent)).toEqual(["Go 1", "Go 2", "Go 3"]);
    render(<WidgetBody data={d} size="s" act={{ run: () => true }} />, root);
    expect(root.querySelectorAll("button.wv-act")).toHaveLength(1);
    render(<WidgetBody data={d} />, root);
    expect(root.querySelectorAll("button")).toHaveLength(0);
    expect(root.querySelectorAll(".wv-act-t")).toHaveLength(3);
  });

  it("sends the typed line as the action's field, empties the box when it worked and keeps the words when it did not", async () => {
    const run = vi.fn<(a: unknown) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<WidgetBody data={{ kind: "list", items: [], add: { id: "t.add.v1", label: "Add a task", field: "title", input: { due: "today" }, done: "Added" } }} act={{ run }} />, root);
    const input = root.querySelector<HTMLInputElement>(".wv-add input") as HTMLInputElement;
    expect(input.getAttribute("aria-label")).toBe("Add a task");
    const type = async (v: string) => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); await tick(); };
    const send = async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await tick(); await tick(); };
    await send();
    expect(run).not.toHaveBeenCalled();
    await type("  Call Priya ");
    await send();
    expect(run).toHaveBeenCalledWith({ id: "t.add.v1", label: "Add a task", input: { due: "today", title: "Call Priya" }, done: "Added" });
    expect(input.value.trim()).toBe("Call Priya");
    await send();
    expect(input.value).toBe("");
  });

  it("lets go of the words after a moment when the action takes long, and offers them back if it fails later", async () => {
    vi.useFakeTimers();
    try {
      const ends: ((ok: boolean) => void)[] = [];
      const run = vi.fn(() => new Promise<boolean>((r) => ends.push(r)));
      render(<WidgetBody data={{ kind: "list", items: [], add: { id: "a.ask.v1", label: "Ask the agent", field: "text" } }} act={{ run }} />, root);
      const input = root.querySelector<HTMLInputElement>(".wv-add input") as HTMLInputElement;
      const step = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
      const ask = async (v: string) => { input.value = v; input.dispatchEvent(new Event("input", { bubbles: true })); await step(1); root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await step(1); };
      const word = () => root.querySelector(".wv-add button:last-of-type")?.textContent;
      await ask("Plan the trip");
      expect([input.value, input.readOnly, word()]).toEqual(["Plan the trip", true, "Sending…"]);
      await step(ADD_WAIT_MS + 10);
      expect([input.value, input.readOnly, input.placeholder]).toEqual(["", false, "Sent. Working on it."]);
      expect(root.querySelector(".wv-add [aria-live]")?.textContent).toBe("Sent. It goes on in the background.");
      ends[0]?.(false); await step(1);
      expect([input.value, input.placeholder]).toEqual(["Plan the trip", "Ask the agent"]);
      // It fails while the next words are being typed: those stay, and the first ones are one press away.
      root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await step(ADD_WAIT_MS + 10);
      input.value = "Something else"; input.dispatchEvent(new Event("input", { bubbles: true })); await step(1);
      ends[1]?.(false); await step(1);
      expect(input.value).toBe("Something else");
      const back = [...root.querySelectorAll<HTMLButtonElement>(".wv-add button")].find((b) => b.textContent === "Bring back") as HTMLButtonElement;
      expect(back.title).toBe("Not sent: Plan the trip");
      back.click(); await step(1);
      expect(input.value).toBe("Plan the trip");
    } finally { vi.useRealTimers(); }
  });

  it("a medium card gives up a row for a box, and another when it has buttons too", () => {
    const items = ["A", "B", "C"].map((title) => ({ title, subtitle: "Today" }));
    const add = { id: "t.add.v1", label: "Add", field: "title" }, actions = [{ id: "t.join.v1", label: "Join" }];
    const rows = (d: object) => { render(<WidgetDetail size="m" data={{ kind: "list", items, ...d }} act={{ run: () => true }} />, root); const n = root.querySelectorAll(".wv-title").length; render(null, root); return n; };
    expect([rows({ add }), rows({ actions }), rows({ add, actions })]).toEqual([2, 2, 1]);
  });

  it("a medium card with no room for \"+1 more\" under its rows says it in its box, until there are words in it", async () => {
    const items = ["A", "B", "C"].map((title) => ({ title, subtitle: "Today" })), add = { id: "t.add.v1", label: "Add", field: "title" };
    const show = (list: object[]) => render(<WidgetDetail size="m" data={{ kind: "list", value: list.length, subtitle: "due", items: list as never, add }} act={{ run: () => true }} />, root);
    show(items);
    expect(root.querySelector(".wv-add")?.textContent).toContain("+1 more");
    const input = root.querySelector<HTMLInputElement>(".wv-add input") as HTMLInputElement;
    input.value = "D";
    await act(async () => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector(".wv-add")?.textContent).not.toContain("more");
    render(null, root);
    show(items.slice(0, 2));
    expect(root.textContent).not.toContain("more");
  });

  it("says Add for a box that adds, and Send for one that asks or describes", async () => {
    for (const [label, word] of [["Add a task", "Add"], ["Ask the agent", "Send"]] as const) {
      render(<WidgetBody data={{ kind: "list", items: [], add: { id: "t.add.v1", label, field: "title" } }} act={{ run: () => true }} />, root);
      const input = root.querySelector<HTMLInputElement>(".wv-add input") as HTMLInputElement;
      input.value = "x"; input.dispatchEvent(new Event("input", { bubbles: true })); await tick();
      expect(root.querySelector(".wv-add button")?.textContent).toBe(word);
      render(null, root);
    }
  });

  it("keeps the keyboard: on the button while it works, then on the next row's tick when the row has gone", async () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const row = (id: string) => ({ id, title: id, action: { id: "t.done.v1", label: "Mark done", icon: "check" } });
    let end = () => {};
    const run = vi.fn(() => new Promise<void>((r) => { end = r; }));
    const draw = (ids: string[]) => render(<WidgetBody data={{ kind: "list", items: ids.map(row) }} act={{ run }} />, root);
    draw(["a", "b"]);
    await tick();
    const first = root.querySelector<HTMLButtonElement>("button.wv-tick") as HTMLButtonElement;
    first.focus(); first.click(); await tick();
    first.click(); await tick();
    expect(run).toHaveBeenCalledTimes(1);
    expect(first.disabled).toBe(false);
    expect(first.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(first);
    draw(["b"]); end(); await tick(); await tick();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Mark done: b");
    vi.restoreAllMocks();
  });

  it("the box lets a dialog have Tab, and Escape once it is empty; Escape while composing clears nothing", async () => {
    render(<WidgetBody data={{ kind: "list", items: [], add: { id: "t.add.v1", label: "Add a task", field: "title" } }} act={{ run: () => true }} />, root);
    const input = root.querySelector("input") as HTMLInputElement;
    const heard: string[] = [];
    const on = (e: KeyboardEvent) => { heard.push(e.key); };
    document.addEventListener("keydown", on);
    const press = async (key: string, init: KeyboardEventInit = {}) => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); await tick(); };
    await press("a"); await press("Tab"); await press("Escape");
    expect(heard).toEqual(["Tab", "Escape"]);
    input.value = "x"; input.dispatchEvent(new Event("input", { bubbles: true })); await tick();
    await press("Escape", { isComposing: true });
    expect(input.value).toBe("x");
    await press("Escape");
    expect(input.value).toBe("");
    expect(heard).toHaveLength(2);
    document.removeEventListener("keydown", on);
  });

  it("offers no box where nothing can be pressed", () => {
    render(<WidgetBody data={{ kind: "list", items: [{ title: "A" }], add: { id: "t.add.v1", label: "Add", field: "title" } }} />, root);
    expect(root.querySelector("form")).toBeNull();
  });
});

describe("rows held back", () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ title: `Row ${i + 1}` }));
  const shown = () => root.querySelectorAll(".wv-title").length;
  const draw = (d: Partial<WgData>, open: boolean, toggle = vi.fn()) => { render(<WidgetBody data={{ kind: "list", items: rows, ...d }} rows={4} unfold={{ open, toggle }} />, root); return toggle; };

  it("are a button that says how many, and stay in the same place to fold again", () => {
    const toggle = draw({}, false), more = root.querySelector<HTMLButtonElement>("button.wv-more")!;
    expect([shown(), more.textContent, more.getAttribute("aria-expanded")]).toEqual([4, "Show 2 more", "false"]);
    more.click();
    expect(toggle).toHaveBeenCalledTimes(1);
    draw({}, true);
    expect([shown(), root.querySelector("button.wv-more")]).toEqual([6, more]);
    expect(more.textContent).toBe("Show fewer");
  });

  it("are counted in words where the app never sent them, and no button shows for nothing", () => {
    // One count at a time: what the app never sent is counted once the rows it did send are shown.
    draw({ value: 20 }, false);
    expect([...root.querySelectorAll(".wv-more")].map((x) => x.textContent)).toEqual(["Show 2 more"]);
    draw({ value: 20 }, true);
    expect([shown(), root.querySelector("div.wv-more")?.textContent]).toEqual([6, "+14 more"]);
    draw({ items: rows.slice(0, 3) }, false);
    expect(root.querySelector(".wv-more")).toBeNull();
  });
});

it("a small world clock says its first city once, and the next one under it", () => {
  const d: WgData = { kind: "list", value: "x", unit: "x", items: [{ title: "Tokyo", clock: "Asia/Tokyo" }, { title: "Paris", clock: "Europe/Paris" }] };
  render(<WidgetBody data={d} size="s" />, root);
  expect(root.querySelector(".wv-unit")?.textContent).toBe("Tokyo");
  expect(root.querySelector(".wv-first .wv-title")?.textContent).toBe("Paris");
  expect(root.querySelector(".wv-first .wv-badge")?.textContent).toMatch(/\d:\d\d/);
  render(<WidgetBody data={{ ...d, items: d.items!.slice(0, 1) }} size="s" />, root);
  expect(root.querySelector(".wv-first .wv-title")?.textContent).toBe("Tokyo");
});

it("says a state line in the words it has room for, and keeps the whole for the tooltip and a screen reader", () => {
  const text = "Couldn't refresh: the portal did not answer.";
  render(<WidgetStateLine text={text} action={{ label: "Open Diagnostics", short: "Open", onClick: () => {} }} />, root);
  // Nothing can be measured here, so the whole is drawn.
  expect(root.querySelector(".wv-state .t")?.textContent).toBe(text);
  expect(root.querySelector<HTMLElement>(".wv-state .t")?.title).toBe(text);
  expect(root.querySelector("button")?.getAttribute("aria-label")).toBe("Open Diagnostics");
  render(<Said text={text} said="Couldn't refresh" />, root);
  expect(root.querySelector("[aria-hidden]")?.textContent).toBe("Couldn't refresh");
  expect(root.querySelector(".sr-only")?.textContent).toBe(text);
});

it("does not say \"0 left\" of a ring that is full", () => {
  const ring = (value: number): WgData => ({ kind: "progress", progress: { value, max: 8, label: value === 8 ? "All done today" : "glasses" } });
  render(<WidgetDetail data={ring(8)} size="m" />, root);
  expect(root.textContent).toContain("All done today");
  expect(root.textContent).not.toContain("left");
  render(<WidgetDetail data={ring(5)} size="m" />, root);
  expect(root.textContent).toContain("3 left");
});
